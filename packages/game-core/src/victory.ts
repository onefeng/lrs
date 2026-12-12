import type { Camp } from "@lrs/protocol";

import type { GamePlayer } from "./model.js";

export function determineWinner(players: readonly GamePlayer[]): Camp | null {
  const aliveWolves = players.filter((player) => player.alive && player.camp === "wolves").length;
  const aliveGood = players.filter((player) => player.alive && player.camp === "good").length;
  if (aliveWolves === 0) return "good";
  if (aliveGood === 0) return "wolves";
  return null;
}
