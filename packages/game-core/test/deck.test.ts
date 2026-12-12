import { describe, expect, it } from "vitest";

import type { Role, SeatNumber } from "@lrs/protocol";

import { createDeck, dealRoles, shuffleDeck } from "../src/index.js";

function roleCounts(roles: Iterable<Role>): Record<Role, number> {
  const counts: Record<Role, number> = {
    wolf: 0,
    white_wolf: 0,
    seer: 0,
    witch: 0,
    hunter: 0,
    wild_child: 0,
    fox: 0,
    reviver: 0,
    villager: 0,
  };

  for (const role of roles) counts[role] += 1;
  return counts;
}

describe("role deck", () => {
  it("builds the five-player deck without a hunter", () => {
    expect(roleCounts(createDeck("standard_5"))).toEqual({
      wolf: 1,
      white_wolf: 0,
      seer: 1,
      witch: 1,
      hunter: 0,
      wild_child: 0,
      fox: 0,
      reviver: 0,
      villager: 2,
    });
  });

  it("builds the documented six-player deck", () => {
    expect(roleCounts(createDeck("standard_6"))).toEqual({
      wolf: 2,
      white_wolf: 0,
      seer: 1,
      witch: 1,
      hunter: 1,
      wild_child: 0,
      fox: 0,
      reviver: 0,
      villager: 1,
    });
  });

  it("builds the six-player wild child deck", () => {
    expect(roleCounts(createDeck("wild_child_6"))).toEqual({
      wolf: 2,
      white_wolf: 0,
      seer: 1,
      witch: 1,
      hunter: 0,
      wild_child: 1,
      fox: 0,
      reviver: 0,
      villager: 1,
    });
  });

  it("builds the documented seven-player deck", () => {
    expect(roleCounts(createDeck("standard_7"))).toEqual({
      wolf: 2,
      white_wolf: 0,
      seer: 1,
      witch: 1,
      hunter: 1,
      wild_child: 0,
      fox: 0,
      reviver: 0,
      villager: 2,
    });
  });

  it("builds the white wolf, fox, and reviver deck", () => {
    expect(roleCounts(createDeck("white_wolf_fox_reviver_7"))).toEqual({
      wolf: 1,
      white_wolf: 1,
      seer: 1,
      witch: 1,
      hunter: 0,
      wild_child: 0,
      fox: 1,
      reviver: 1,
      villager: 1,
    });
  });

  it("deals one role to every unique seat", () => {
    const seats: SeatNumber[] = [1, 2, 3, 4, 5];
    const roles = dealRoles(seats, "standard_5", () => 0);

    expect(roles.size).toBe(5);
    expect([...roles.keys()]).toEqual(seats);
    expect(roleCounts(roles.values())).toEqual(roleCounts(createDeck("standard_5")));
  });

  it("rejects seats that do not match the selected game mode", () => {
    const seats: SeatNumber[] = [1, 2, 3, 4, 5];
    expect(() => dealRoles(seats, "standard_6", () => 0)).toThrow(
      "standard_6 requires exactly 6 seats",
    );
  });

  it("rejects an invalid random index", () => {
    expect(() => shuffleDeck(createDeck("standard_6"), (maxExclusive) => maxExclusive)).toThrow(
      RangeError,
    );
  });
});
