import type { Camp } from "@lrs/protocol";

import type { GamePlayer } from "./model.js";

export function determineWinner(players: readonly GamePlayer[]): Camp | null {
  const aliveWolves = players.filter((player) => player.alive && player.role === "wolf").length;
  const aliveGood = players.filter((player) => player.alive && player.role !== "wolf").length;
  if (aliveWolves === 0) return "good";
  if (aliveGood === 0) return "wolves";
  return null;
}
