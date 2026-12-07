import { createHash, randomBytes, randomUUID } from "node:crypto";

import type { GameConfig, RoomId, SeatNumber } from "@lrs/protocol";

export type PlayerRecord = {
  id: string;
  seat: SeatNumber;
  resumeTokenHash: string;
  online: boolean;
  ready: boolean;
};

export type RoomRecord = {
  roomId: RoomId;
  status: "waiting" | "playing" | "round_ended" | "closed";
  config: GameConfig;
  version: number;
  players: Map<string, PlayerRecord>;
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class RoomRepository {
  #activeRoom: RoomRecord | null = null;

  create(roomId: RoomId, config: GameConfig): RoomRecord {
    if (this.#activeRoom?.status !== "closed" && this.#activeRoom !== null) {
      throw new RoomRepositoryError("ROOM_ALREADY_EXISTS");
    }
    const room: RoomRecord = {
      roomId,
      status: "waiting",
      config,
      version: 0,
      players: new Map(),
    };
    this.#activeRoom = room;
    return room;
  }

  find(roomId: RoomId): RoomRecord | null {
    return this.#activeRoom?.roomId === roomId ? this.#activeRoom : null;
  }

  join(roomId: RoomId): { roomId: RoomId; seat: SeatNumber; resumeToken: string } {
    const room = this.find(roomId);
    if (room === null) throw new RoomRepositoryError("ROOM_NOT_FOUND");
    if (room.status === "closed") throw new RoomRepositoryError("ROOM_CLOSED");
    if (room.status !== "waiting") throw new RoomRepositoryError("ROOM_ALREADY_STARTED");
    if (room.players.size >= room.config.capacity) throw new RoomRepositoryError("ROOM_FULL");

    const usedSeats = new Set([...room.players.values()].map((player) => player.seat));
    const seat = Array.from({ length: room.config.capacity }, (_, index) => index + 1).find(
      (candidate) => !usedSeats.has(candidate as SeatNumber),
    ) as SeatNumber | undefined;
    if (seat === undefined) throw new RoomRepositoryError("ROOM_FULL");

    const resumeToken = randomBytes(32).toString("base64url");
    const player: PlayerRecord = {
      id: randomUUID(),
      seat,
      resumeTokenHash: hashToken(resumeToken),
      online: true,
      ready: false,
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
}

export class RoomRepositoryError extends Error {
  constructor(
    readonly code:
      | "ROOM_NOT_FOUND"
      | "ROOM_ALREADY_EXISTS"
      | "ROOM_FULL"
      | "ROOM_ALREADY_STARTED"
      | "ROOM_CLOSED",
  ) {
    super(code);
  }
}
