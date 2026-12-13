import { createHash, randomBytes, randomUUID } from "node:crypto";

import {
  type AudioTask,
  type GameCapacity,
  type GameConfig,
  type Role,
  type RoomId,
  type SeatNumber,
} from "@lrs/protocol";
import { GAME_MODE_DEFINITIONS } from "@lrs/protocol/game-catalog";
import type { DeathCause } from "@lrs/game-core";

import type { RoundState } from "../game/round-state.js";

export type PlayerRecord = {
  id: string;
  seat: SeatNumber;
  remark: string;
  resumeTokenHash: string;
  online: boolean;
  ready: boolean;
  releaseAt: number | null;
  role: Role | null;
  alive: boolean;
  skillsDisabled: boolean;
  deathCauses: DeathCause[];
};

export type RoomRecord = {
  roomId: RoomId;
  instanceId: string;
  status: "waiting" | "playing" | "round_ended" | "closed";
  capacity: GameCapacity;
  config: GameConfig;
  version: number;
  players: Map<string, PlayerRecord>;
  round: RoundState | null;
  startAt: number | null;
  speakerSeat: SeatNumber | null;
  waitingForAudio: boolean;
  audio: {
    sequence: number;
    currentTask: AudioTask | null;
    completedPhaseInstanceIds: Set<string>;
    errorCode: string | null;
  };
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class RoomRepository {
  #activeRoom: RoomRecord | null = null;

  getActive(): RoomRecord | null {
    return this.#activeRoom;
  }

  create(roomId: RoomId, config: GameConfig): RoomRecord {
    if (this.#activeRoom?.status !== "closed" && this.#activeRoom !== null) {
      throw new RoomRepositoryError("ROOM_ALREADY_EXISTS");
    }
    const room: RoomRecord = {
      roomId,
      status: "waiting",
      instanceId: randomUUID(),
      capacity: GAME_MODE_DEFINITIONS[config.gameModeId].capacity,
      config,
      version: 0,
      players: new Map(),
      round: null,
      startAt: null,
      speakerSeat: null,
      waitingForAudio: false,
      audio: {
        sequence: 0,
        currentTask: null,
        completedPhaseInstanceIds: new Set(),
        errorCode: null,
      },
    };
    this.#activeRoom = room;
    return room;
  }

  find(roomId: RoomId): RoomRecord | null {
    return this.#activeRoom?.roomId === roomId ? this.#activeRoom : null;
  }

  close(roomId: RoomId): RoomRecord {
    const room = this.find(roomId);
    if (room === null) throw new RoomRepositoryError("ROOM_NOT_FOUND");
    room.status = "closed";
    room.players.clear();
    room.version += 1;
    return room;
  }

  rebuild(currentRoomId: RoomId, newRoomId: RoomId, config: GameConfig): RoomRecord {
    if (this.find(currentRoomId) === null) throw new RoomRepositoryError("ROOM_NOT_FOUND");
    this.#activeRoom = null;
    return this.create(newRoomId, config);
  }

  join(roomId: RoomId): { roomId: RoomId; seat: SeatNumber; resumeToken: string } {
    const room = this.find(roomId);
    if (room === null) throw new RoomRepositoryError("ROOM_NOT_FOUND");
    if (room.status === "closed") throw new RoomRepositoryError("ROOM_CLOSED");
    if (room.status !== "waiting" && room.status !== "round_ended") {
      throw new RoomRepositoryError("ROOM_ALREADY_STARTED");
    }
    if (room.players.size >= room.capacity) throw new RoomRepositoryError("ROOM_FULL");

    const usedSeats = new Set([...room.players.values()].map((player) => player.seat));
    const seat = Array.from({ length: room.capacity }, (_, index) => index + 1).find(
      (candidate) => !usedSeats.has(candidate as SeatNumber),
    ) as SeatNumber | undefined;
    if (seat === undefined) throw new RoomRepositoryError("ROOM_FULL");

    const resumeToken = randomBytes(32).toString("base64url");
    const player: PlayerRecord = {
      id: randomUUID(),
      seat,
      remark: "",
      resumeTokenHash: hashToken(resumeToken),
      online: false,
      ready: false,
      releaseAt: null,
      role: null,
      alive: true,
      skillsDisabled: false,
      deathCauses: [],
    };
    room.players.set(player.id, player);
    room.version += 1;
    return { roomId, seat, resumeToken };
  }

  findPlayerByToken(token: string): { room: RoomRecord; player: PlayerRecord } | null {
    const room = this.#activeRoom;
    if (room === null) return null;
    const tokenHash = hashToken(token);
    const player = [...room.players.values()].find(
      (candidate) => candidate.resumeTokenHash === tokenHash,
    );
    return player === undefined ? null : { room, player };
  }

  setPlayerOnline(roomId: RoomId, playerId: string, online: boolean): RoomRecord | null {
    const room = this.find(roomId);
    const player = room?.players.get(playerId);
    if (room === null || room === undefined || player === undefined || player.online === online) {
      return room ?? null;
    }
    player.online = online;
    player.releaseAt = null;
    if (!online) player.ready = false;
    room.version += 1;
    return room;
  }

  updatePlayerRemark(roomId: RoomId, playerId: string, remark: string): RoomRecord {
    const room = this.find(roomId);
    if (room === null) throw new RoomRepositoryError("ROOM_NOT_FOUND");
    if (room.status !== "waiting") throw new RoomRepositoryError("REMARK_UPDATE_NOT_ALLOWED");
    const player = room.players.get(playerId);
    if (player === undefined) throw new RoomRepositoryError("PLAYER_NOT_FOUND");
    if (player.remark !== remark) {
      player.remark = remark;
      room.version += 1;
    }
    return room;
  }

  leave(roomId: RoomId, playerId: string): RoomRecord {
    const room = this.find(roomId);
    if (room === null) throw new RoomRepositoryError("ROOM_NOT_FOUND");
    if (room.status !== "round_ended" && room.status !== "waiting")
      throw new RoomRepositoryError("ROOM_ALREADY_STARTED");
    if (room.players.delete(playerId)) room.version += 1;
    return room;
  }

  kickPlayer(roomId: RoomId, seat: SeatNumber): { room: RoomRecord; player: PlayerRecord } {
    const room = this.find(roomId);
    if (room === null) throw new RoomRepositoryError("ROOM_NOT_FOUND");
    if (room.status !== "waiting" && room.status !== "round_ended") {
      throw new RoomRepositoryError("PLAYER_REMOVAL_NOT_ALLOWED");
    }
    const player = [...room.players.values()].find((candidate) => candidate.seat === seat);
    if (player === undefined) throw new RoomRepositoryError("PLAYER_NOT_FOUND");
    room.players.delete(player.id);
    room.version += 1;
    return { room, player };
  }
}

export class RoomRepositoryError extends Error {
  constructor(
    readonly code:
      | "ROOM_NOT_FOUND"
      | "ROOM_ALREADY_EXISTS"
      | "ROOM_FULL"
      | "ROOM_ALREADY_STARTED"
      | "ROOM_CLOSED"
      | "PLAYER_NOT_FOUND"
      | "REMARK_UPDATE_NOT_ALLOWED"
      | "PLAYER_REMOVAL_NOT_ALLOWED",
  ) {
    super(code);
  }
}
