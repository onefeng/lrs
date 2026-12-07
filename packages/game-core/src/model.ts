import type { Role, SeatNumber } from "@lrs/protocol";

export type DeathCause = "wolf_attack" | "witch_poison" | "exile" | "hunter_shot";

export type GamePlayer = {
  seat: SeatNumber;
  role: Role;
  alive: boolean;
  deathCauses: DeathCause[];
};

export type PendingDeath = {
  seat: SeatNumber;
  cause: DeathCause;
};

export type WitchInventory = {
  antidoteAvailable: boolean;
  poisonAvailable: boolean;
  antidoteEverUsed: boolean;
};

export type WitchAction =
  { type: "none" } | { type: "antidote" } | { type: "poison"; target: SeatNumber };
