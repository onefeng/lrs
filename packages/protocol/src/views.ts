import type { Camp, GameCapacity, GameConfig, Role, RoomId, SeatNumber } from "./game.js";

export type SpeechPlan = {
  seats: SeatNumber[];
  direction: "clockwise" | "counterclockwise" | "random";
};

export type PublicPlayerView = {
  seat: SeatNumber;
  remark: string;
  alive: boolean;
  role?: Role;
};

export type JudgePlayerView = PublicPlayerView & {
  online: boolean;
  ready: boolean;
  releaseAt?: number;
};

export type PublicRoomView = {
  roomId: RoomId;
  status: "waiting" | "playing" | "round_ended" | "closed";
  capacity: GameCapacity;
  occupied: number;
  version: number;
};

export type RoomAvailability = PublicRoomView & {
  instanceId: string;
  online: number;
  nextReleaseAt: number | null;
  serverNow: number;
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

export type RevivalHistoryEntry = {
  type: "revival";
  night: number;
  seat: SeatNumber;
};

export type WhiteWolfHistoryEntry = {
  type: "white_wolf";
  day: number;
  whiteWolf: SeatNumber;
  target: SeatNumber;
};

export type GameHistoryEntry =
  NightHistoryEntry | VoteHistoryEntry | RevivalHistoryEntry | WhiteWolfHistoryEntry;

type HostingView = {
  hosting: GameConfig["hosting"];
  audioSeats: SeatNumber[];
  speakerSeat: SeatNumber | null;
  startAt: number | null;
};
export type JudgeRoomView = PublicRoomView &
  HostingView & {
    phase: string | null;
    phaseInstanceId: string | null;
    deadlineAt: number | null;
    serverNow: number;
    paused: boolean;
    audioTaskPending: boolean;
    audioError: string | null;
    config: GameConfig;
    winner: Camp | null;
    speechPlan: SpeechPlan | null;
    currentSpeakerSeat: SeatNumber | null;
    publicDeaths: SeatNumber[];
    history: GameHistoryEntry[];
    players: JudgePlayerView[];
  };

export type PlayerRoomView = PublicRoomView &
  HostingView & {
    self: {
      seat: SeatNumber;
      remark: string;
      online: boolean;
      ready: boolean;
      role: Role | null;
      alive: boolean;
      skillsDisabled: boolean;
      actionSubmitted: boolean;
      selectedTarget: SeatNumber | null;
      selectableTargets: SeatNumber[];
      seerResult: Camp | null;
      wildChild: {
        modelSeat: SeatNumber | null;
        turned: boolean;
      } | null;
      fox: {
        successfulReversals: number;
        canReverse: boolean;
      } | null;
      reviver: {
        available: boolean;
      } | null;
      whiteWolf: {
        canExplode: boolean;
        targets: SeatNumber[];
      } | null;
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
    speechPlan: SpeechPlan | null;
    currentSpeakerSeat: SeatNumber | null;
    publicDeaths: SeatNumber[];
    history: GameHistoryEntry[];
    players: JudgePlayerView[];
  };
