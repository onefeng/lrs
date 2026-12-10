import { describe, expect, it } from "vitest";

import { gameConfigSchema, playerActionPayloadSchema, roomIdSchema } from "../src/index.js";

describe("protocol schemas", () => {
  it("accepts a valid room id", () => {
    expect(roomIdSchema.parse("42")).toBe("42");
  });

  it("rejects room ids outside 10 through 99", () => {
    expect(() => roomIdSchema.parse("09")).toThrow();
    expect(() => roomIdSchema.parse("100")).toThrow();
  });

  it("applies the documented timer defaults", () => {
    expect(gameConfigSchema.parse({ gameModeId: "standard_5" })).toEqual({
      gameModeId: "standard_5",
      lastWordsMode: "standard",
      wolvesActionSeconds: 60,
      witchActionSeconds: 60,
      seerActionSeconds: 60,
      hunterActionSeconds: 30,
      speechSeconds: 120,
      voteSeconds: 30,
    });
    expect(
      gameConfigSchema.parse({ gameModeId: "standard_5", lastWordsMode: "greedy" }).lastWordsMode,
    ).toBe("greedy");
  });

  it("validates realtime command payloads", () => {
    expect(playerActionPayloadSchema.parse({ type: "wolf", target: null })).toEqual({
      type: "wolf",
      target: null,
    });
    expect(() =>
      playerActionPayloadSchema.parse({ type: "witch", action: { type: "poison", target: 9 } }),
    ).toThrow();
    expect(playerActionPayloadSchema.parse({ type: "vote", target: null })).toEqual({
      type: "vote",
      target: null,
    });
    expect(playerActionPayloadSchema.parse({ type: "leave" })).toEqual({ type: "leave" });
  });
});
