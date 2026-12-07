import type { JudgeRoomView, PlayerRoomView, PublicRoomView } from "@lrs/protocol";

import type { PlayerRecord, RoomRecord } from "../room/repository.js";

function projectBase(room: RoomRecord): PublicRoomView {
  return {
    roomId: room.roomId,
    status: room.status,
    capacity: room.config.capacity,
    occupied: room.players.size,
    version: room.version,
  };
}

export function projectForAnonymous(room: RoomRecord): PublicRoomView {
  return projectBase(room);
}

export function projectForJudge(room: RoomRecord): JudgeRoomView {
  return {
    ...projectBase(room),
    phase: room.round?.phase ?? null,
    deadlineAt: room.round?.phaseDeadlineAt ?? null,
    paused: room.round?.phase === "paused",
    audioReady: room.audioReady,
    players: [...room.players.values()]
      .sort((left, right) => left.seat - right.seat)
      .map((player) => ({
        seat: player.seat,
        online: player.online,
        ready: player.ready,
      })),
  };
}

export function projectForPlayer(room: RoomRecord, player: PlayerRecord): PlayerRoomView {
  return {
    ...projectBase(room),
    self: {
      seat: player.seat,
      online: player.online,
      ready: player.ready,
      role: player.role,
      alive: player.alive,
    },
    phase: room.round?.phase ?? null,
    deadlineAt: room.round?.phaseDeadlineAt ?? null,
    players: [...room.players.values()]
      .sort((left, right) => left.seat - right.seat)
      .map((candidate) => ({ seat: candidate.seat })),
  };
}
