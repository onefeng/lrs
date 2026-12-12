import type { Camp, SeatNumber } from "@lrs/protocol";

import type { GamePlayer } from "./model.js";

export function inspectPlayer(
  seerSeat: SeatNumber,
  targetSeat: SeatNumber,
  players: readonly GamePlayer[],
): Camp {
  if (seerSeat === targetSeat) throw new Error("SEER_CANNOT_INSPECT_SELF");
  const target = players.find((player) => player.seat === targetSeat);
  if (target === undefined || !target.alive) throw new Error("INVALID_SEER_TARGET");
  return target.camp === "wolves" ? "wolves" : "good";
}
