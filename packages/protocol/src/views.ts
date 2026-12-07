import type { RoomId, SeatNumber } from "./game.js";

export type PublicPlayerView = {
  seat: SeatNumber;
};

export type JudgePlayerView = PublicPlayerView & {
  online: boolean;
  ready: boolean;
};

export type PublicRoomView = {
  roomId: RoomId;
  status: "waiting" | "playing" | "round_ended" | "closed";
  capacity: 6 | 7;
  occupied: number;
  version: number;
};

export type JudgeRoomView = PublicRoomView & {
  players: JudgePlayerView[];
};

export type PlayerRoomView = PublicRoomView & {
  self: {
    seat: SeatNumber;
    online: boolean;
    ready: boolean;
  };
  players: PublicPlayerView[];
};
