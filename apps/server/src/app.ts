import Fastify, { type FastifyInstance } from "fastify";
import { ZodError } from "zod";

import type { AppConfig } from "./config/env.js";
import { registerHealthRoutes } from "./http/health.js";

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
  return app;
}
