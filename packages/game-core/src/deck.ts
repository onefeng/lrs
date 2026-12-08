import type { Role, SeatNumber } from "@lrs/protocol";

export type RandomIndex = (maxExclusive: number) => number;

const DECKS: Readonly<Record<5 | 6 | 7, readonly Role[]>> = {
  5: ["wolf", "wolf", "seer", "witch", "villager"],
  6: ["wolf", "wolf", "seer", "witch", "hunter", "villager"],
  7: ["wolf", "wolf", "seer", "witch", "hunter", "villager", "villager"],
};

export function createDeck(capacity: 5 | 6 | 7): Role[] {
  return [...DECKS[capacity]];
}

export function shuffleDeck(deck: readonly Role[], randomIndex: RandomIndex): Role[] {
  const shuffled = [...deck];

  for (let index = shuffled.length - 1; index > 0; index -= 1) {
    const swapIndex = randomIndex(index + 1);
    if (!Number.isInteger(swapIndex) || swapIndex < 0 || swapIndex > index) {
      throw new RangeError(`Random index ${swapIndex} is outside 0..${index}`);
    }

    [shuffled[index], shuffled[swapIndex]] = [shuffled[swapIndex]!, shuffled[index]!];
  }

  return shuffled;
}

export function dealRoles(
  seats: readonly SeatNumber[],
  randomIndex: RandomIndex,
): ReadonlyMap<SeatNumber, Role> {
  if (seats.length !== 5 && seats.length !== 6 && seats.length !== 7) {
    throw new RangeError("A game requires exactly 5, 6, or 7 seats");
  }

  const uniqueSeats = new Set(seats);
  if (uniqueSeats.size !== seats.length) {
    throw new Error("Seat numbers must be unique");
  }

  const roles = shuffleDeck(createDeck(seats.length), randomIndex);
  return new Map(seats.map((seat, index) => [seat, roles[index]!]));
}
