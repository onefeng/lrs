import type { SeatNumber } from "@lrs/protocol";

import type { GamePlayer } from "./model.js";

export type VoteResult =
  { kind: "exile"; seat: SeatNumber } | { kind: "tie"; seats: SeatNumber[] } | { kind: "no_exile" };

export function speechOrder(players: readonly GamePlayer[]): SeatNumber[] {
  return players
    .filter((player) => player.alive)
    .map((player) => player.seat)
    .sort((left, right) => left - right);
}

export function resolveVote(votes: readonly (SeatNumber | null)[]): VoteResult {
  const counts = new Map<SeatNumber, number>();
  for (const target of votes) {
    if (target !== null) counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  if (counts.size === 0) return { kind: "no_exile" };

  const highest = Math.max(...counts.values());
  const leaders = [...counts.entries()]
    .filter(([, count]) => count === highest)
    .map(([seat]) => seat)
    .sort((left, right) => left - right);
  return leaders.length === 1
    ? { kind: "exile", seat: leaders[0]! }
    : { kind: "tie", seats: leaders };
}

export function validateVoteTarget(
  target: SeatNumber | null,
  aliveSeats: ReadonlySet<SeatNumber>,
  candidates?: ReadonlySet<SeatNumber>,
): void {
  if (target === null) return;
  if (!aliveSeats.has(target) || (candidates !== undefined && !candidates.has(target))) {
    throw new Error("INVALID_VOTE_TARGET");
  }
}
