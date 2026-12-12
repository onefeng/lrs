import type { FastifyInstance } from "fastify";

import { isJudgeRequest } from "../auth/routes.js";
import type { AdminSessionStore } from "../auth/session-store.js";
import type { RoomRepository } from "../room/repository.js";

function readBearerToken(authorization: string | undefined): string | undefined {
  if (authorization === undefined) return undefined;
  const [scheme, token, extra] = authorization.split(" ");
  if (scheme !== "Bearer" || token === undefined || extra !== undefined) return undefined;
  return token;
}

export async function registerSessionRoutes(
  app: FastifyInstance,
  sessions: AdminSessionStore,
  rooms: RoomRepository,
): Promise<void> {
  app.get("/api/v1/session", async (request) => {
    const token = readBearerToken(request.headers.authorization);
    const match = token === undefined ? null : rooms.findPlayerByToken(token);
    if (match !== null) {
      return {
        ok: true,
        data: {
          kind: "player" as const,
          roomId: match.room.roomId,
          seat: match.player.seat,
        },
      };
    }

    if (token === undefined && isJudgeRequest(request, sessions)) {
      return { ok: true, data: { kind: "judge" as const } };
    }

    return { ok: true, data: { kind: "anonymous" as const } };
  });
}
