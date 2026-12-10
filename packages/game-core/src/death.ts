import type { LastWordsMode, SeatNumber } from "@lrs/protocol";

import type { GamePlayer, PendingDeath } from "./model.js";

export function applyDeaths(
  players: readonly GamePlayer[],
  deaths: readonly PendingDeath[],
): { players: GamePlayer[]; newlyDead: SeatNumber[] } {
  const deathsBySeat = new Map<SeatNumber, PendingDeath["cause"][]>();
  for (const death of deaths) {
    const causes = deathsBySeat.get(death.seat) ?? [];
    if (!causes.includes(death.cause)) causes.push(death.cause);
    deathsBySeat.set(death.seat, causes);
  }

  const newlyDead: SeatNumber[] = [];
  const updated = players.map((player) => {
    const causes = deathsBySeat.get(player.seat);
    if (causes === undefined) return { ...player, deathCauses: [...player.deathCauses] };
    if (player.alive) newlyDead.push(player.seat);
    return {
      ...player,
      alive: false,
      deathCauses: [...new Set([...player.deathCauses, ...causes])],
    };
  });
  return { players: updated, newlyDead: newlyDead.sort((left, right) => left - right) };
}

export function canHunterShoot(player: GamePlayer): boolean {
  return player.role === "hunter" && !player.alive && !player.deathCauses.includes("witch_poison");
}

export function canLeaveLastWords(input: {
  causes: readonly PendingDeath["cause"][];
  nightNumber: number;
  mode: LastWordsMode;
}): boolean {
  if (input.causes.length === 0 || input.causes.includes("witch_poison")) return false;
  if (input.mode === "greedy") return true;
  return input.causes.includes("exile") || input.nightNumber === 1;
}
