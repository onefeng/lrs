import type { SeatNumber } from "@lrs/protocol";

export function resolveWolfVotes(votes: readonly (SeatNumber | null)[]): SeatNumber | null {
  const counts = new Map<SeatNumber, number>();
  for (const target of votes) {
    if (target !== null) counts.set(target, (counts.get(target) ?? 0) + 1);
  }
  if (counts.size === 0) return null;

  const highest = Math.max(...counts.values());
  const leaders = [...counts.entries()].filter(([, count]) => count === highest);
  return leaders.length === 1 ? leaders[0]![0] : null;
}
