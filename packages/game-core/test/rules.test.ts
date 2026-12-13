import { describe, expect, it } from "vitest";

import type { SeatNumber } from "@lrs/protocol";

import {
  applyDeaths,
  canHunterShoot,
  canLeaveLastWords,
  determineWinner,
  inspectPlayer,
  resolveVote,
  resolveWitchAction,
  resolveWolfVotes,
  speechOrder,
  validateVoteTarget,
  visibleWolfTargetForWitch,
  type GamePlayer,
  type WitchInventory,
} from "../src/index.js";

const players: GamePlayer[] = [
  { seat: 1, role: "wolf", camp: "wolves", alive: true, deathCauses: [] },
  { seat: 2, role: "wolf", camp: "wolves", alive: true, deathCauses: [] },
  { seat: 3, role: "seer", camp: "good", alive: true, deathCauses: [] },
  { seat: 4, role: "witch", camp: "good", alive: true, deathCauses: [] },
  { seat: 5, role: "hunter", camp: "good", alive: true, deathCauses: [] },
  { seat: 6, role: "villager", camp: "good", alive: true, deathCauses: [] },
];

const inventory: WitchInventory = {
  antidoteAvailable: true,
  poisonAvailable: true,
  antidoteEverUsed: false,
};

describe("wolf settlement", () => {
  it("selects the unique highest target and treats ties as no kill", () => {
    expect(resolveWolfVotes([3, 3])).toBe(3);
    expect(resolveWolfVotes([3, 4])).toBeNull();
    expect(resolveWolfVotes([null, null])).toBeNull();
  });
});

describe("witch rules", () => {
  it("consumes the antidote and hides later wolf targets", () => {
    const result = resolveWitchAction({
      action: { type: "antidote" },
      inventory,
      nightNumber: 1,
      witchSeat: 4,
      wolfTarget: 4,
      aliveSeats: new Set<SeatNumber>([1, 2, 3, 4, 5, 6]),
    });
    expect(result.wolfAttackPrevented).toBe(true);
    expect(result.inventory.antidoteAvailable).toBe(false);
    expect(visibleWolfTargetForWitch(result.inventory, 3)).toBeNull();
  });

  it("rejects self-save after the first night and only consumes one poison", () => {
    expect(() =>
      resolveWitchAction({
        action: { type: "antidote" },
        inventory,
        nightNumber: 2,
        witchSeat: 4,
        wolfTarget: 4,
        aliveSeats: new Set<SeatNumber>([1, 2, 3, 4, 5, 6]),
      }),
    ).toThrow("WITCH_SELF_SAVE_ONLY_FIRST_NIGHT");

    const poisoned = resolveWitchAction({
      action: { type: "poison", target: 5 },
      inventory,
      nightNumber: 1,
      witchSeat: 4,
      wolfTarget: 3,
      aliveSeats: new Set<SeatNumber>([1, 2, 3, 4, 5, 6]),
    });
    expect(poisoned.inventory.poisonAvailable).toBe(false);
    expect(poisoned.additionalDeaths).toEqual([{ seat: 5, cause: "witch_poison" }]);
  });
});

describe("seer, death, and hunter rules", () => {
  it("returns only the inspected camp and rejects self inspection", () => {
    expect(inspectPlayer(3, 1, players)).toBe("wolves");
    expect(inspectPlayer(3, 6, players)).toBe("good");
    expect(() => inspectPlayer(3, 3, players)).toThrow("SEER_CANNOT_INSPECT_SELF");
  });

  it("deduplicates deaths and prevents a poisoned hunter from shooting", () => {
    const result = applyDeaths(players, [
      { seat: 5, cause: "wolf_attack" },
      { seat: 5, cause: "witch_poison" },
      { seat: 5, cause: "witch_poison" },
    ]);
    const hunter = result.players.find((player) => player.seat === 5)!;
    expect(result.newlyDead).toEqual([5]);
    expect(hunter.deathCauses).toEqual(["wolf_attack", "witch_poison"]);
    expect(canHunterShoot(hunter)).toBe(false);
  });

  it("applies the documented last-words rules", () => {
    expect(canLeaveLastWords({ causes: ["wolf_attack"], nightNumber: 1, mode: "standard" })).toBe(
      true,
    );
    expect(canLeaveLastWords({ causes: ["hunter_shot"], nightNumber: 1, mode: "standard" })).toBe(
      true,
    );
    expect(canLeaveLastWords({ causes: ["witch_poison"], nightNumber: 1, mode: "standard" })).toBe(
      false,
    );
    expect(
      canLeaveLastWords({
        causes: ["wolf_attack", "witch_poison"],
        nightNumber: 1,
        mode: "standard",
      }),
    ).toBe(false);
    expect(canLeaveLastWords({ causes: ["wolf_attack"], nightNumber: 2, mode: "standard" })).toBe(
      false,
    );
    expect(canLeaveLastWords({ causes: ["exile"], nightNumber: 3, mode: "standard" })).toBe(true);
  });

  it("allows every non-poison death to leave last words in greedy mode", () => {
    expect(canLeaveLastWords({ causes: ["wolf_attack"], nightNumber: 3, mode: "greedy" })).toBe(
      true,
    );
    expect(canLeaveLastWords({ causes: ["hunter_shot"], nightNumber: 3, mode: "greedy" })).toBe(
      true,
    );
    expect(canLeaveLastWords({ causes: ["exile"], nightNumber: 3, mode: "greedy" })).toBe(true);
    expect(
      canLeaveLastWords({
        causes: ["hunter_shot", "witch_poison"],
        nightNumber: 3,
        mode: "greedy",
      }),
    ).toBe(false);
  });
});

describe("day and victory rules", () => {
  it("orders alive speakers and resolves both unique and tied votes", () => {
    const deadSeatThree = players.map((player) =>
      player.seat === 3 ? { ...player, alive: false } : player,
    );
    expect(speechOrder(deadSeatThree, null, (limit) => (limit === 2 ? 0 : 2))).toEqual({
      seats: [4, 5, 6, 1, 2],
      direction: "clockwise",
    });
    expect(speechOrder(deadSeatThree, 1, (limit) => (limit === 2 ? 1 : 0))).toEqual({
      seats: [2, 1, 6, 5, 4],
      direction: "counterclockwise",
    });
    expect(speechOrder([], null, () => 0).seats).toEqual([]);
    expect(speechOrder(players.slice(0, 1), 1, () => 0).seats).toEqual([1]);
    expect(resolveVote([2, 2, null, 3])).toEqual({ kind: "exile", seat: 2 });
    expect(resolveVote([2, 3, null, null])).toEqual({ kind: "tie", seats: [2, 3] });
    expect(resolveVote([null, null])).toEqual({ kind: "no_exile" });
  });

  it("limits second-round targets to tied candidates", () => {
    const alive = new Set<SeatNumber>([1, 2, 3, 4, 5, 6]);
    const tied = new Set<SeatNumber>([2, 3]);
    expect(() => validateVoteTarget(4, alive, tied)).toThrow("INVALID_VOTE_TARGET");
    expect(() => validateVoteTarget(2, alive, tied)).not.toThrow();
  });

  it("detects both victory conditions immediately", () => {
    expect(
      determineWinner(players.map((player) => ({ ...player, alive: player.role !== "wolf" }))),
    ).toBe("good");
    expect(
      determineWinner(players.map((player) => ({ ...player, alive: player.role === "wolf" }))),
    ).toBe("wolves");
    expect(determineWinner(players)).toBeNull();
  });

  it("uses a transformed wild child's effective camp for inspection and victory", () => {
    const transformed: GamePlayer[] = [
      { seat: 1, role: "wolf", camp: "wolves", alive: false, deathCauses: ["exile"] },
      { seat: 2, role: "wild_child", camp: "wolves", alive: true, deathCauses: [] },
      { seat: 3, role: "seer", camp: "good", alive: true, deathCauses: [] },
    ];
    expect(inspectPlayer(3, 2, transformed)).toBe("wolves");
    expect(determineWinner(transformed)).toBeNull();
    expect(
      determineWinner(
        transformed.map((player) =>
          player.seat === 3 ? { ...player, alive: false, deathCauses: ["wolf_attack"] } : player,
        ),
      ),
    ).toBe("wolves");
  });
});
