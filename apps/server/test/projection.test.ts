import { describe, expect, it } from "vitest";

import { gameConfigSchema } from "@lrs/protocol";

import { RoundMachine } from "../src/game/round-machine.js";
import { projectForAnonymous, projectForJudge, projectForPlayer } from "../src/projection/room.js";
import { RoomRepository } from "../src/room/repository.js";

describe("room projections", () => {
  it("only exposes information allowed for each principal", () => {
    const rooms = new RoomRepository();
    const room = rooms.create("42", gameConfigSchema.parse({ gameModeId: "standard_6" }));
    const joined = rooms.join("42");
    const match = rooms.findPlayerByToken(joined.resumeToken);
    expect(match).not.toBeNull();
    if (match === null) return;
    rooms.updatePlayerRemark("42", match.player.id, "小明");

    const anonymous = projectForAnonymous(room);
    const judge = projectForJudge(room);
    const player = projectForPlayer(room, match.player);

    expect(anonymous).toEqual({
      roomId: "42",
      status: "waiting",
      capacity: 6,
      occupied: 1,
      version: 2,
    });
    expect(judge).toMatchObject({
      phase: null,
      deadlineAt: null,
      paused: false,
      audioTaskPending: false,
      audioError: null,
      config: gameConfigSchema.parse({ gameModeId: "standard_6" }),
      winner: null,
      currentSpeakerSeat: null,
      publicDeaths: [],
      history: [],
      players: [{ seat: 1, remark: "小明", online: false, ready: false, alive: true }],
    });
    expect(player.self).toEqual({
      seat: 1,
      remark: "小明",
      online: false,
      ready: false,
      role: null,
      alive: true,
      skillsDisabled: false,
      actionSubmitted: false,
      selectedTarget: null,
      selectableTargets: [],
      seerResult: null,
      wildChild: null,
      fox: null,
      reviver: null,
      whiteWolf: null,
      witch: null,
    });
    expect(player.players).toEqual([
      { seat: 1, remark: "小明", alive: true, online: false, ready: false },
    ]);
    expect(player.history).toEqual([]);

    for (const view of [anonymous, judge, player]) {
      expect(JSON.stringify(view)).not.toContain("resumeToken");
      expect(JSON.stringify(view)).not.toContain(match.player.id);
    }
  });

  it("projects private role actions only to the owning player", () => {
    const rooms = new RoomRepository();
    const room = rooms.create("42", gameConfigSchema.parse({ gameModeId: "standard_6" }));
    for (let index = 0; index < 6; index += 1) rooms.join("42");
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    machine.advanceAudio(room);
    machine.advanceAudio(room);
    const wolf = [...room.players.values()].find((player) => player.role === "wolf")!;
    const nonWolf = [...room.players.values()].find((player) => player.role !== "wolf")!;
    machine.submitWolfAction(room, wolf.id, nonWolf.seat);

    const wolfView = projectForPlayer(room, wolf);
    const otherView = projectForPlayer(room, nonWolf);
    expect(wolfView.self).toMatchObject({
      actionSubmitted: true,
      selectedTarget: nonWolf.seat,
    });
    expect(wolfView.self.selectableTargets).toHaveLength(6);
    expect(otherView.self.actionSubmitted).toBe(false);
    expect(otherView.self.selectableTargets).toEqual([]);
    expect(JSON.stringify(projectForJudge(room))).not.toContain('"role"');
    expect(JSON.stringify(projectForJudge(room))).not.toContain(`"selectedTarget":${nonWolf.seat}`);
  });
});
