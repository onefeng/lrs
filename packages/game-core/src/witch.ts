import type { SeatNumber } from "@lrs/protocol";

import type { PendingDeath, WitchAction, WitchInventory } from "./model.js";

export type WitchResolution = {
  inventory: WitchInventory;
  wolfAttackPrevented: boolean;
  additionalDeaths: PendingDeath[];
};

export function visibleWolfTargetForWitch(
  inventory: WitchInventory,
  wolfTarget: SeatNumber | null,
): SeatNumber | null {
  return inventory.antidoteEverUsed ? null : wolfTarget;
}

export function resolveWitchAction(input: {
  action: WitchAction;
  inventory: WitchInventory;
  nightNumber: number;
  witchSeat: SeatNumber;
  wolfTarget: SeatNumber | null;
  aliveSeats: ReadonlySet<SeatNumber>;
}): WitchResolution {
  const { action, inventory, nightNumber, witchSeat, wolfTarget, aliveSeats } = input;
  if (action.type === "none") {
    return { inventory: { ...inventory }, wolfAttackPrevented: false, additionalDeaths: [] };
  }

  if (action.type === "antidote") {
    if (!inventory.antidoteAvailable || wolfTarget === null) {
      throw new Error("ANTIDOTE_NOT_AVAILABLE");
    }
    if (wolfTarget === witchSeat && nightNumber !== 1) {
      throw new Error("WITCH_SELF_SAVE_ONLY_FIRST_NIGHT");
    }
    return {
      inventory: {
        ...inventory,
        antidoteAvailable: false,
        antidoteEverUsed: true,
      },
      wolfAttackPrevented: true,
      additionalDeaths: [],
    };
  }

  if (!inventory.poisonAvailable) throw new Error("POISON_NOT_AVAILABLE");
  if (!aliveSeats.has(action.target)) throw new Error("INVALID_POISON_TARGET");
  return {
    inventory: { ...inventory, poisonAvailable: false },
    wolfAttackPrevented: false,
    additionalDeaths: [{ seat: action.target, cause: "witch_poison" }],
  };
}
