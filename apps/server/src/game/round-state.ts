import type { Camp, GamePhase, SeatNumber } from "@lrs/protocol";
import type { PendingDeath, WitchAction, WitchInventory } from "@lrs/game-core";

export type RoundState = {
  roundNumber: number;
  nightNumber: number;
  phase: GamePhase;
  phaseBeforePause: Exclude<GamePhase, "paused"> | null;
  phaseInstanceId: string;
  phaseStartedAt: number;
  phaseDeadlineAt: number | null;
  remainingMsWhenPaused: number | null;
  wolfVotes: Map<string, SeatNumber | null>;
  wolfTarget: SeatNumber | null;
  wolfAttackPrevented: boolean;
  witchAction: WitchAction | null;
  witchInventory: WitchInventory;
  seerTarget: SeatNumber | null;
  seerResults: Map<string, Camp>;
  pendingDeaths: PendingDeath[];
  publicDeaths: SeatNumber[];
  winner: Camp | null;
};
