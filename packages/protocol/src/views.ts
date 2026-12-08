import type { Camp, GameConfig, Role, RoomId, SeatNumber } from "./game.js";

export type PublicPlayerView = {
  seat: SeatNumber;
  alive: boolean;
  role?: Role;
};

export type JudgePlayerView = PublicPlayerView & {
  online: boolean;
  ready: boolean;
};

export type PublicRoomView = {
  roomId: RoomId;
  status: "waiting" | "playing" | "round_ended" | "closed";
  capacity: 5 | 6 | 7;
  occupied: number;
  version: number;
};

export type JudgeRoomView = PublicRoomView & {
  phase: string | null;
  phaseInstanceId: string | null;
  deadlineAt: number | null;
  serverNow: number;
  paused: boolean;
  audioReady: boolean;
  audioTaskPending: boolean;
  audioError: string | null;
  config: GameConfig;
  winner: Camp | null;
  currentSpeakerSeat: SeatNumber | null;
  publicDeaths: SeatNumber[];
  players: JudgePlayerView[];
};

export type PlayerRoomView = PublicRoomView & {
  self: {
    seat: SeatNumber;
    online: boolean;
    ready: boolean;
    role: Role | null;
    alive: boolean;
    actionSubmitted: boolean;
    selectedTarget: SeatNumber | null;
    selectableTargets: SeatNumber[];
    seerResult: Camp | null;
    witch: {
      antidoteAvailable: boolean;
      poisonAvailable: boolean;
      wolfTarget: SeatNumber | null;
      lastAction: "none" | "antidote" | "poison" | null;
    } | null;
  };
  phase: string | null;
  phaseInstanceId: string | null;
  deadlineAt: number | null;
  serverNow: number;
  winner: Camp | null;
  currentSpeakerSeat: SeatNumber | null;
  publicDeaths: SeatNumber[];
  players: PublicPlayerView[];
};
