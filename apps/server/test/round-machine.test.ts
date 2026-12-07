import { describe, expect, it } from "vitest";

import { gameConfigSchema } from "@lrs/protocol";

import { RoundMachine } from "../src/game/round-machine.js";
import { projectForJudge, projectForPlayer } from "../src/projection/room.js";
import { RoomRepository } from "../src/room/repository.js";

function createFullRoom() {
  const rooms = new RoomRepository();
  const room = rooms.create("42", gameConfigSchema.parse({ capacity: 6 }));
  for (let index = 0; index < 6; index += 1) rooms.join("42");
  rooms.setAudioReady("42", true);
  return room;
}

describe("round machine", () => {
  it("requires a full room and enabled judge audio", () => {
    const rooms = new RoomRepository();
    const room = rooms.create("42", gameConfigSchema.parse({ capacity: 6 }));
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    expect(() => machine.start(room)).toThrow("ROOM_NOT_FULL");
    for (let index = 0; index < 6; index += 1) rooms.join("42");
    expect(() => machine.start(room)).toThrow("AUDIO_NOT_READY");
  });

  it("deals private roles and completes the first night", () => {
    const room = createFullRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);

    const players = [...room.players.values()];
    expect(players.every((player) => player.role !== null)).toBe(true);
    const judgeJson = JSON.stringify(projectForJudge(room));
    expect(judgeJson).not.toContain('"role"');
    expect(projectForPlayer(room, players[0]!).self.role).toBe(players[0]!.role);

    machine.advanceAudio(room);
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("wolves_action");

    const wolves = players.filter((player) => player.role === "wolf");
    const target = players.find((player) => player.role !== "wolf")!;
    for (const wolf of wolves) machine.submitWolfAction(room, wolf.id, target.seat);
    expect(room.round?.phase).toBe("wolves_close_audio");

    machine.advanceAudio(room);
    machine.advanceAudio(room);
    const witch = players.find((player) => player.role === "witch")!;
    machine.submitWitchAction(room, witch.id, { type: "none" });

    machine.advanceAudio(room);
    machine.advanceAudio(room);
    const seer = players.find((player) => player.role === "seer")!;
    const inspected = players.find((player) => player.id !== seer.id && player.alive)!;
    machine.submitSeerAction(room, seer.id, inspected.seat);
    expect(room.round?.seerResults.get(seer.id)).toBe(
      inspected.role === "wolf" ? "wolves" : "good",
    );

    machine.advanceAudio(room);
    machine.advanceAudio(room);
    expect(target.alive).toBe(false);
    expect(room.round?.publicDeaths).toEqual([target.seat]);
    expect(room.round?.phase).toBe("day_announcement_audio");
  });

  it("freezes and restores a timed phase", () => {
    let now = 5_000;
    const room = createFullRoom();
    const machine = new RoundMachine(
      () => now,
      () => 0,
    );
    machine.start(room);
    machine.advanceAudio(room);
    machine.advanceAudio(room);
    expect(room.round?.phaseDeadlineAt).toBe(65_000);

    now = 15_000;
    machine.pause(room);
    expect(room.round?.phase).toBe("paused");
    expect(room.round?.remainingMsWhenPaused).toBe(50_000);

    now = 30_000;
    machine.resume(room);
    expect(room.round?.phase).toBe("wolves_action");
    expect(room.round?.phaseDeadlineAt).toBe(80_000);
  });
});
