import cookie from "@fastify/cookie";
import rateLimit from "@fastify/rate-limit";
import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";

import { registerAuthRoutes } from "./auth/routes.js";
import { AdminSessionStore } from "./auth/session-store.js";
import type { AppConfig } from "./config/env.js";
import { registerHealthRoutes } from "./http/health.js";
import { GameService } from "./game/game-service.js";
import { RealtimeGateway } from "./realtime/gateway.js";
import { RoomConfirmationStore } from "./room/confirmation-store.js";
import { RoomRepository } from "./room/repository.js";
import { registerRoomRoutes } from "./room/routes.js";
import { registerSessionRoutes } from "./session/routes.js";

export async function buildApp(config: AppConfig): Promise<FastifyInstance> {
  const app = Fastify({
    logger: {
      level: config.logLevel,
      redact: {
        paths: [
          "req.headers.authorization",
          "req.headers.cookie",
          "password",
          "resumeToken",
          "sessionSecret",
        ],
        censor: "[REDACTED]",
      },
    },
  });

  await app.register(cookie, { secret: config.sessionSecret });
  await app.register(rateLimit, { global: false });

  app.setNotFoundHandler(async (_request, reply) => {
    return reply.status(404).send({
      ok: false,
      error: {
        code: "ROUTE_NOT_FOUND",
        message: "请求的资源不存在",
      },
    });
  });

  app.setErrorHandler(async (error, _request, reply) => {
    if (error instanceof ZodError) {
      return reply.status(400).send({
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "请求参数不合法",
        },
      });
    }

    app.log.error({ err: error }, "Unhandled request error");
    return reply.status(500).send({
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "服务器内部错误",
      },
    });
  });

  await registerHealthRoutes(app);
  const sessions = new AdminSessionStore();
  const rooms = new RoomRepository();
  const confirmations = new RoomConfirmationStore();
  const games = new GameService(rooms);
  const realtime = new RealtimeGateway(app, rooms, sessions, games);
  games.setBroadcaster((room) => realtime.broadcastRoom(room));
  app.addHook("onClose", async () => games.dispose());
  await registerAuthRoutes(app, { passwordHash: config.adminPasswordHash, sessions });
  await registerRoomRoutes(app, rooms, sessions, confirmations, (room) =>
    games.publishExternalChange(room),
  );
  await registerSessionRoutes(app, sessions, rooms);
  return app;
}
