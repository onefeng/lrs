import { readdir, stat } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { audioTaskSchema, gameConfigSchema } from "@lrs/protocol";

import { audioAssetManifest, isAudioAssetFile } from "../src/audio/manifest.js";
import { buildAudioTask, buildCountdownTask } from "../src/audio/task-builder.js";
import { RoundMachine } from "../src/game/round-machine.js";
import { RoomRepository } from "../src/room/repository.js";

function startedRoom() {
  const rooms = new RoomRepository();
  const room = rooms.create("42", gameConfigSchema.parse({ gameModeId: "standard_6" }));
  for (let index = 0; index < 6; index += 1) rooms.join("42");
  new RoundMachine(
    () => 1_000,
    () => 0,
  ).start(room);
  return room;
}

function startedWildChildRoom() {
  const rooms = new RoomRepository();
  const room = rooms.create("42", gameConfigSchema.parse({ gameModeId: "wild_child_6" }));
  for (let index = 0; index < 6; index += 1) rooms.join("42");
  const machine = new RoundMachine(
    () => 1_000,
    () => 0,
  );
  machine.start(room);
  return { room, machine };
}

function startedSpecialRoom() {
  const rooms = new RoomRepository();
  const room = rooms.create(
    "42",
    gameConfigSchema.parse({ gameModeId: "white_wolf_fox_reviver_7" }),
  );
  for (let index = 0; index < 7; index += 1) rooms.join("42");
  const machine = new RoundMachine(
    () => 1_000,
    () => 0,
  );
  machine.start(room);
  return { room, machine };
}

describe("audio manifest and task builder", () => {
  it("contains unique, protocol-safe asset names", () => {
    expect(new Set(audioAssetManifest).size).toBe(audioAssetManifest.length);
    expect(audioAssetManifest.every((file) => /^[a-z0-9_]+\.m4a$/.test(file))).toBe(true);
    expect(isAudioAssetFile("audio_test.m4a")).toBe(true);
    expect(isAudioAssetFile("private_target.m4a")).toBe(false);
  });

  it("ships every non-empty production audio asset", async () => {
    const audioDirectory = resolve(import.meta.dirname, "../../web/public/audio");
    const actualFiles = (await readdir(audioDirectory))
      .filter((file) => file.endsWith(".m4a"))
      .sort();
    expect(actualFiles).toEqual([...audioAssetManifest].sort());

    const fileStats = await Promise.all(
      audioAssetManifest.map((file) => stat(resolve(audioDirectory, file))),
    );
    expect(fileStats.every((file) => file.isFile() && file.size > 0)).toBe(true);
  });

  it("builds a blocking opening task without private game data", () => {
    const room = startedRoom();
    const task = buildAudioTask(room, 1);
    expect(audioTaskSchema.parse(task)).toEqual(task);
    expect(task).toMatchObject({
      sequence: 1,
      blocking: true,
      clips: [{ file: "game_start.m4a" }, { file: "night_begin.m4a" }, { file: "night_begin.m4a" }],
    });
    const serialized = JSON.stringify(task);
    for (const player of room.players.values()) expect(serialized).not.toContain(player.id);
  });

  it("does not announce game start again on later nights", () => {
    const room = startedRoom();
    room.round!.nightNumber = 2;

    expect(buildAudioTask(room, 2)?.clips).toEqual([
      { file: "night_begin.m4a" },
      { file: "night_begin.m4a" },
    ]);
  });

  it("plays the wild child opening and closing prompts only before the first wolf phase", () => {
    const { room, machine } = startedWildChildRoom();
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("wild_child_open_audio");
    expect(buildAudioTask(room, 2)?.clips).toEqual([
      { file: "wild_child_open.m4a" },
      { file: "wild_child_action.m4a" },
    ]);

    machine.advanceAudio(room);
    const wildChild = [...room.players.values()].find((player) => player.role === "wild_child")!;
    const model = [...room.players.values()].find((player) => player.id !== wildChild.id)!;
    machine.submitWildChildChoice(room, wildChild.id, model.seat);
    expect(buildAudioTask(room, 3)?.clips).toEqual([{ file: "wild_child_close.m4a" }]);

    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("wolves_open_audio");
    room.round!.nightNumber = 2;
    room.round!.phase = "night_begin_audio";
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("wolves_open_audio");
  });

  it("plays reviver and fox opening and closing prompts", () => {
    const { room, machine } = startedSpecialRoom();
    room.round!.nightNumber = 2;
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("reviver_open_audio");
    expect(buildAudioTask(room, 2)?.clips).toEqual([
      { file: "reviver_open.m4a" },
      { file: "reviver_action.m4a" },
    ]);
    room.round!.phase = "reviver_close_audio";
    expect(buildAudioTask(room, 3)?.clips).toEqual([{ file: "reviver_close.m4a" }]);

    room.round!.phase = "fox_open_audio";
    expect(buildAudioTask(room, 4)?.clips).toEqual([
      { file: "fox_open.m4a" },
      { file: "fox_action.m4a" },
    ]);
    room.round!.phase = "fox_close_audio";
    expect(buildAudioTask(room, 5)?.clips).toEqual([{ file: "fox_close.m4a" }]);
  });

  it("announces the fox independent victory", () => {
    const { room } = startedSpecialRoom();
    room.round!.phase = "round_ended";
    room.round!.winner = "fox";
    expect(buildAudioTask(room, 6)?.clips).toEqual([{ file: "win_fox.m4a" }]);
  });

  it("composes public death announcements from number clips", () => {
    const room = startedRoom();
    room.round!.phase = "day_announcement_audio";
    room.round!.latestDeaths = [1, 4];
    const task = buildAudioTask(room, 2);
    expect(task?.clips.map((clip) => clip.file)).toEqual([
      "day_begin.m4a",
      "night_death_prefix.m4a",
      "player_1.m4a",
      "conjunction_and.m4a",
      "player_4.m4a",
    ]);
  });

  it("announces the revived player during the day opening", () => {
    const { room } = startedSpecialRoom();
    room.round!.phase = "day_announcement_audio";
    room.round!.latestDeaths = [];
    room.round!.reviverTarget = 4;

    expect(buildAudioTask(room, 3)?.clips.map((clip) => clip.file)).toEqual([
      "day_begin.m4a",
      "night_no_death.m4a",
      "revived_player_prefix.m4a",
      "player_4.m4a",
    ]);
  });

  it("announces the player taken by the white wolf", () => {
    const { room } = startedSpecialRoom();
    room.round!.phase = "white_wolf_result_audio";
    room.round!.history.push({ type: "white_wolf", day: 1, whiteWolf: 2, target: 5 });

    expect(buildAudioTask(room, 4)?.clips).toEqual([
      { file: "white_wolf_target_prefix.m4a" },
      { file: "player_5.m4a" },
    ]);
  });

  it("keeps the seer result visible for two extra seconds", () => {
    const room = startedRoom();
    room.round!.phase = "seer_result_audio";
    expect(buildAudioTask(room, 2)?.clips).toEqual([
      { file: "seer_result_ready.m4a", pauseAfterMs: 2_000 },
    ]);
  });

  it("prepends the action timeout announcement to the resulting phase", () => {
    const room = startedRoom();
    room.round!.phase = "wolves_close_audio";
    room.round!.actionTimeoutAnnouncementPhaseId = room.round!.phaseInstanceId;

    expect(buildAudioTask(room, 2)?.clips).toEqual([
      { file: "action_time_end.m4a" },
      { file: "wolves_close.m4a" },
    ]);
  });

  it("announces the start of daytime speeches before the first speaker", () => {
    const room = startedRoom();
    room.round!.phase = "day_speech";
    room.round!.speechQueue = [1, 2, 3, 4, 5, 6];

    expect(buildAudioTask(room, 2)?.clips).toEqual([
      { file: "day_speech_begin.m4a" },
      { file: "prompt_please.m4a" },
      { file: "player_1.m4a" },
      { file: "speech_start_suffix.m4a" },
    ]);
  });

  it("announces each speech ending and the end of the full daytime round", () => {
    const room = startedRoom();
    room.round!.phase = "speech_end_audio";
    room.round!.speechEndContext = "day_speech";
    room.round!.speechQueue = [2];
    expect(buildAudioTask(room, 2)?.clips).toEqual([{ file: "speech_end.m4a" }]);

    room.round!.speechQueue = [];
    expect(buildAudioTask(room, 3)?.clips).toEqual([
      { file: "speech_end.m4a" },
      { file: "all_speeches_end.m4a" },
    ]);

    room.round!.speechEndContext = "last_words";
    expect(buildAudioTask(room, 4)?.clips).toEqual([{ file: "last_words_end.m4a" }]);
  });

  it("announces tie, revote tie, and no-exile vote results", () => {
    const room = startedRoom();
    room.round!.phase = "vote_result_audio";
    const vote = {
      type: "vote" as const,
      day: 1,
      round: 1 as const,
      ballots: [],
      tally: [],
      result: { kind: "tie" as const, seats: [1, 2] as const },
    };
    room.round!.history = [vote];
    expect(buildAudioTask(room, 2)?.clips).toEqual([
      { file: "vote_end.m4a" },
      { file: "vote_tie.m4a" },
      { file: "tie_speech_begin.m4a" },
    ]);

    room.round!.history = [{ ...vote, round: 2 }];
    expect(buildAudioTask(room, 3)?.clips).toEqual([
      { file: "vote_end.m4a" },
      { file: "revote_tie_no_exile.m4a" },
    ]);

    room.round!.history = [{ ...vote, result: { kind: "no_exile" } }];
    expect(buildAudioTask(room, 4)?.clips).toEqual([
      { file: "vote_end.m4a" },
      { file: "vote_no_exile.m4a" },
    ]);
  });

  it("announces the hunter's target before continuing to last words", () => {
    const room = startedRoom();
    room.round!.phase = "hunter_result_audio";
    room.round!.latestDeaths = [3];
    const task = buildAudioTask(room, 3);
    expect(task).toMatchObject({
      blocking: true,
      clips: [
        { file: "hunter_target_prefix.m4a" },
        { file: "player_3.m4a" },
        { file: "hunter_end.m4a" },
      ],
    });
  });

  it("announces the exiled player before continuing to last words", () => {
    const room = startedRoom();
    room.round!.phase = "exile_settlement";
    room.round!.exiledSeat = 4;
    const task = buildAudioTask(room, 4);
    expect(task).toMatchObject({
      blocking: true,
      clips: [
        { file: "vote_end.m4a" },
        { file: "exiled_player_prefix.m4a" },
        { file: "player_4.m4a" },
      ],
    });
  });

  it("maps timed phases to a single ten-second reminder", () => {
    const room = startedRoom();
    room.round!.phase = "vote_round_1";
    expect(buildCountdownTask(room, 3)?.clips).toEqual([{ file: "vote_time_10s.m4a" }]);
    room.round!.phase = "night_begin_audio";
    expect(buildCountdownTask(room, 4)).toBeNull();
  });
});
