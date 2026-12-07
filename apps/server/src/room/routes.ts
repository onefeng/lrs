import type { FastifyInstance } from "fastify";

import { createRoomSchema, joinRoomSchema } from "@lrs/protocol";

import { requireJudge } from "../auth/routes.js";
import type { AdminSessionStore } from "../auth/session-store.js";
import { RoomRepositoryError, type RoomRepository } from "./repository.js";

const roomErrorMessages: Record<RoomRepositoryError["code"], string> = {
  ROOM_NOT_FOUND: "房间不存在",
  ROOM_ALREADY_EXISTS: "已有活动房间，请先关闭或重建",
  ROOM_FULL: "房间人数已满",
  ROOM_ALREADY_STARTED: "游戏已经开始，无法加入",
  ROOM_CLOSED: "房间已经关闭",
};

export async function registerRoomRoutes(
  app: FastifyInstance,
  rooms: RoomRepository,
  sessions: AdminSessionStore,
): Promise<void> {
  app.post("/api/v1/rooms", { preHandler: requireJudge(sessions) }, async (request, reply) => {
    const input = createRoomSchema.parse(request.body);
    try {
      const room = rooms.create(input.roomId, input.config);
      return reply.status(201).send({
        ok: true,
        data: {
          roomId: room.roomId,
          status: room.status,
          capacity: room.config.capacity,
          version: room.version,
        },
      });
    } catch (error) {
      if (error instanceof RoomRepositoryError) {
        return reply.status(409).send({
          ok: false,
          error: { code: error.code, message: roomErrorMessages[error.code] },
        });
      }
      throw error;
    }
  });

  app.post("/api/v1/rooms/:roomId/join", async (request, reply) => {
    const params = joinRoomSchema.parse(request.params);
    try {
      return reply.status(201).send({ ok: true, data: rooms.join(params.roomId) });
    } catch (error) {
      if (error instanceof RoomRepositoryError) {
        return reply.status(error.code === "ROOM_NOT_FOUND" ? 404 : 409).send({
          ok: false,
          error: { code: error.code, message: roomErrorMessages[error.code] },
        });
      }
      throw error;
    }
  });
}
