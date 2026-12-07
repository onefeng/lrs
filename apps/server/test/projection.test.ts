import { describe, expect, it } from "vitest";

import { gameConfigSchema } from "@lrs/protocol";

import { projectForAnonymous, projectForJudge, projectForPlayer } from "../src/projection/room.js";
import { RoomRepository } from "../src/room/repository.js";

describe("room projections", () => {
  it("only exposes information allowed for each principal", () => {
    const rooms = new RoomRepository();
    const room = rooms.create("42", gameConfigSchema.parse({ capacity: 6 }));
    const joined = rooms.join("42");
    const match = rooms.findPlayerByToken(joined.resumeToken);
    expect(match).not.toBeNull();
    if (match === null) return;

    const anonymous = projectForAnonymous(room);
    const judge = projectForJudge(room);
    const player = projectForPlayer(room, match.player);

    expect(anonymous).toEqual({
      roomId: "42",
      status: "waiting",
      capacity: 6,
      occupied: 1,
      version: 1,
    });
    expect(judge).toMatchObject({
      phase: null,
      deadlineAt: null,
      paused: false,
      audioReady: false,
      players: [{ seat: 1, online: false, ready: false }],
    });
    expect(player.self).toEqual({
      seat: 1,
      online: false,
      ready: false,
      role: null,
      alive: true,
    });
    expect(player.players).toEqual([{ seat: 1 }]);

    for (const view of [anonymous, judge, player]) {
      expect(JSON.stringify(view)).not.toContain("resumeToken");
      expect(JSON.stringify(view)).not.toContain(match.player.id);
    }
  });
});
