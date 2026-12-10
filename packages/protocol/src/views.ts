import type { Camp, GameCapacity, GameConfig, Role, RoomId, SeatNumber } from "./game.js";

export type PublicPlayerView = {
  seat: SeatNumber;
  remark: string;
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
  capacity: GameCapacity;
  occupied: number;
  version: number;
};

export type NightHistoryEntry = {
  type: "night";
  night: number;
  deaths: SeatNumber[];
};

export type VoteHistoryEntry = {
  type: "vote";
  day: number;
  round: 1 | 2;
  ballots: Array<{ voter: SeatNumber; target: SeatNumber | null }>;
  tally: Array<{ target: SeatNumber | null; count: number }>;
  result:
    | { kind: "exile"; seat: SeatNumber }
    | { kind: "tie"; seats: SeatNumber[] }
    | { kind: "no_exile" };
};

export type GameHistoryEntry = NightHistoryEntry | VoteHistoryEntry;

export type JudgeRoomView = PublicRoomView & {
  phase: string | null;
  phaseInstanceId: string | null;
  deadlineAt: number | null;
  serverNow: number;
  paused: boolean;
  audioTaskPending: boolean;
  audioError: string | null;
  config: GameConfig;
  winner: Camp | null;
  currentSpeakerSeat: SeatNumber | null;
  publicDeaths: SeatNumber[];
  history: GameHistoryEntry[];
  players: JudgePlayerView[];
};

export type PlayerRoomView = PublicRoomView & {
  self: {
    seat: SeatNumber;
    remark: string;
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
  history: GameHistoryEntry[];
  players: PublicPlayerView[];
};
