import type { GameModeId, Role, SeatNumber } from "@lrs/protocol";
import { GAME_MODE_DEFINITIONS } from "@lrs/protocol/game-catalog";

export type RandomIndex = (maxExclusive: number) => number;

export function createDeck(gameModeId: GameModeId): Role[] {
  return [...GAME_MODE_DEFINITIONS[gameModeId].roles];
}

export function shuffleDeck(deck: readonly Role[], randomIndex: RandomIndex): Role[] {
  return shuffle(deck, randomIndex);
}

export function shuffle<T>(items: readonly T[], randomIndex: RandomIndex): T[] {
  const shuffled = [...items];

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
  gameModeId: GameModeId,
  randomIndex: RandomIndex,
): ReadonlyMap<SeatNumber, Role> {
  const definition = GAME_MODE_DEFINITIONS[gameModeId];
  if (seats.length !== definition.capacity) {
    throw new RangeError(`${gameModeId} requires exactly ${definition.capacity} seats`);
  }

  const uniqueSeats = new Set(seats);
  if (uniqueSeats.size !== seats.length) {
    throw new Error("Seat numbers must be unique");
  }

  const roles = shuffleDeck(createDeck(gameModeId), randomIndex);
  return new Map(seats.map((seat, index) => [seat, roles[index]!]));
}
