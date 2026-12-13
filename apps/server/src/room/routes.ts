import type { FastifyInstance } from "fastify";

import {
  createRoomSchema,
  type RoomAvailability,
  joinRoomSchema,
  kickPlayerParamsSchema,
  rebuildRoomSchema,
  roomConfirmationSchema,
} from "@lrs/protocol";

import { isJudgeRequest, requireJudge } from "../auth/routes.js";
import type { AdminSessionStore } from "../auth/session-store.js";
import { projectForAnonymous, projectForJudge, projectForPlayer } from "../projection/room.js";
import type { RoomConfirmationStore } from "./confirmation-store.js";
import { RoomRepositoryError, type RoomRecord, type RoomRepository } from "./repository.js";

const roomErrorMessages: Record<RoomRepositoryError["code"], string> = {
  ROOM_NOT_FOUND: "房间不存在",
  ROOM_ALREADY_EXISTS: "已有活动房间，请先关闭或重建",
  ROOM_FULL: "房间人数已满",
  ROOM_ALREADY_STARTED: "游戏已经开始，无法加入",
  ROOM_CLOSED: "房间已经关闭",
  PLAYER_NOT_FOUND: "该座位没有玩家",
  REMARK_UPDATE_NOT_ALLOWED: "只能在游戏开始前修改备注",
  PLAYER_REMOVAL_NOT_ALLOWED: "游戏进行中，无法移出玩家",
};

export async function registerRoomRoutes(
  app: FastifyInstance,
  rooms: RoomRepository,
  sessions: AdminSessionStore,
  confirmations: RoomConfirmationStore,
  onRoomChanged: (room: RoomRecord) => void,
  onPlayerKicked: (playerId: string, message?: string) => void,
): Promise<void> {
  app.post("/api/v1/rooms", { preHandler: requireJudge(sessions) }, async (request, reply) => {
    const input = createRoomSchema.parse(request.body);
    try {
      const room = rooms.create(input.roomId, input.config);
      onRoomChanged(room);
      return reply.status(201).send({
        ok: true,
        data: {
          roomId: room.roomId,
          status: room.status,
          capacity: room.capacity,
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

  app.get("/api/v1/rooms/:roomId/availability", async (request, reply) => {
    reply.header("cache-control", "no-store");
    const { roomId } = joinRoomSchema.parse(request.params);
    const room = rooms.find(roomId);
    if (!room)
      return reply.status(404).send({
        ok: false,
        error: { code: "ROOM_NOT_FOUND", message: roomErrorMessages.ROOM_NOT_FOUND },
      });
    const players = [...room.players.values()];
    const deadlines = players.flatMap((p) => (p.releaseAt === null ? [] : [p.releaseAt]));
    return {
      ok: true,
      data: {
        ...projectForAnonymous(room),
        instanceId: room.instanceId,
        online: players.filter((p) => p.online).length,
        nextReleaseAt: deadlines.length ? Math.min(...deadlines) : null,
        serverNow: Date.now(),
      } satisfies RoomAvailability,
    };
  });

  app.post("/api/v1/rooms/:roomId/join", async (request, reply) => {
    const params = joinRoomSchema.parse(request.params);
    try {
      const instance = request.headers["x-room-instance"];
      if (instance !== undefined && rooms.find(params.roomId)?.instanceId !== instance)
        throw new RoomRepositoryError("ROOM_CLOSED");
      const joined = rooms.join(params.roomId);
      const room = rooms.find(params.roomId);
      if (room !== null) onRoomChanged(room);
      return reply.status(201).send({ ok: true, data: joined });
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

  app.get("/api/v1/rooms/:roomId/snapshot", async (request, reply) => {
    const params = joinRoomSchema.parse(request.params);
    const room = rooms.find(params.roomId);
    if (room === null) {
      return reply.status(404).send({
        ok: false,
        error: { code: "ROOM_NOT_FOUND", message: roomErrorMessages.ROOM_NOT_FOUND },
      });
    }
    if (isJudgeRequest(request, sessions)) {
      return { ok: true, data: projectForJudge(room) };
    }
    const authorization = request.headers.authorization;
    const token = authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
    const match = token === undefined ? null : rooms.findPlayerByToken(token);
    if (match !== null && match.room.roomId === room.roomId) {
      return { ok: true, data: projectForPlayer(room, match.player) };
    }
    return { ok: true, data: projectForAnonymous(room) };
  });

  app.get(
    "/api/v1/rooms/:roomId/players/:seat/role",
    { preHandler: requireJudge(sessions) },
    async (request, reply) => {
      reply.header("cache-control", "no-store");
      const params = kickPlayerParamsSchema.parse(request.params);
      const room = rooms.find(params.roomId);
      if (room === null) {
        return reply.status(404).send({
          ok: false,
          error: { code: "ROOM_NOT_FOUND", message: roomErrorMessages.ROOM_NOT_FOUND },
        });
      }
      const player = [...room.players.values()].find((item) => item.seat === params.seat);
      if (player === undefined) {
        return reply.status(404).send({
          ok: false,
          error: { code: "PLAYER_NOT_FOUND", message: roomErrorMessages.PLAYER_NOT_FOUND },
        });
      }
      if (room.config.hosting === "auto" && room.status === "playing")
        return reply
          .status(403)
          .send({ ok: false, error: { code: "FORBIDDEN", message: "自动主持期间不能查看身份" } });
      if (player.role === null) {
        return reply.status(409).send({
          ok: false,
          error: { code: "GAME_NOT_STARTED", message: "游戏尚未开始，身份还未分配" },
        });
      }
      return { ok: true, data: { seat: player.seat, role: player.role } };
    },
  );

  app.delete(
    "/api/v1/rooms/:roomId/players/:seat",
    { preHandler: requireJudge(sessions) },
    async (request, reply) => {
      const params = kickPlayerParamsSchema.parse(request.params);
      try {
        const { room, player } = rooms.kickPlayer(params.roomId, params.seat);
        onPlayerKicked(player.id);
        onRoomChanged(room);
        return { ok: true, data: projectForJudge(room) };
      } catch (error) {
        if (error instanceof RoomRepositoryError) {
          return reply.status(error.code === "PLAYER_NOT_FOUND" ? 404 : 409).send({
            ok: false,
            error: { code: error.code, message: roomErrorMessages[error.code] },
          });
        }
        throw error;
      }
    },
  );

  app.post(
    "/api/v1/rooms/:roomId/confirmation",
    { preHandler: requireJudge(sessions) },
    async (request, reply) => {
      const params = joinRoomSchema.parse(request.params);
      const input = roomConfirmationSchema.parse(request.body);
      if (rooms.find(params.roomId) === null) {
        return reply.status(404).send({
          ok: false,
          error: { code: "ROOM_NOT_FOUND", message: roomErrorMessages.ROOM_NOT_FOUND },
        });
      }
      return { ok: true, data: confirmations.issue(params.roomId, input.action) };
    },
  );

  app.delete(
    "/api/v1/rooms/:roomId",
    { preHandler: requireJudge(sessions) },
    async (request, reply) => {
      const params = joinRoomSchema.parse(request.params);
      const token = request.headers["x-confirmation-token"];
      if (typeof token !== "string" || !confirmations.consume(token, params.roomId, "close")) {
        return reply.status(409).send({
          ok: false,
          error: { code: "CONFIRMATION_INVALID", message: "关闭确认已失效，请重新确认" },
        });
      }
      const oldPlayers = [...(rooms.find(params.roomId)?.players.keys() ?? [])];
      const room = rooms.close(params.roomId);
      for (const id of oldPlayers) onPlayerKicked(id, "房间已关闭，请重新加入");
      onRoomChanged(room);
      return { ok: true, data: projectForJudge(room) };
    },
  );

  app.post(
    "/api/v1/rooms/:roomId/rebuild",
    { preHandler: requireJudge(sessions) },
    async (request, reply) => {
      const params = joinRoomSchema.parse(request.params);
      const input = rebuildRoomSchema.parse(request.body);
      if (!confirmations.consume(input.confirmationToken, params.roomId, "rebuild")) {
        return reply.status(409).send({
          ok: false,
          error: { code: "CONFIRMATION_INVALID", message: "重建确认已失效，请重新确认" },
        });
      }
      const oldPlayers = [...(rooms.find(params.roomId)?.players.keys() ?? [])];
      const room = rooms.rebuild(params.roomId, input.roomId, input.config);
      for (const id of oldPlayers) onPlayerKicked(id, "房间已重建，请重新加入");
      onRoomChanged(room);
      return { ok: true, data: projectForJudge(room) };
    },
  );
}
