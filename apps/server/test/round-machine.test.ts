import { describe, expect, it } from "vitest";

import { gameConfigSchema } from "@lrs/protocol";

import { RoundMachine } from "../src/game/round-machine.js";
import { projectForJudge, projectForPlayer } from "../src/projection/room.js";
import { RoomRepository } from "../src/room/repository.js";
import type { PlayerRecord, RoomRecord } from "../src/room/repository.js";

function createFullRoom() {
  const rooms = new RoomRepository();
  const room = rooms.create("42", gameConfigSchema.parse({ gameModeId: "standard_6" }));
  for (let index = 0; index < 6; index += 1) rooms.join("42");
  return room;
}

function createFullWildChildRoom() {
  const rooms = new RoomRepository();
  const room = rooms.create("42", gameConfigSchema.parse({ gameModeId: "wild_child_6" }));
  for (let index = 0; index < 6; index += 1) rooms.join("42");
  return room;
}

function createFullSpecialRoom() {
  const rooms = new RoomRepository();
  const room = rooms.create(
    "42",
    gameConfigSchema.parse({ gameModeId: "white_wolf_fox_reviver_7" }),
  );
  for (let index = 0; index < 7; index += 1) rooms.join("42");
  return room;
}

function playerAt(room: RoomRecord, seat: number): PlayerRecord {
  return [...room.players.values()].find((player) => player.seat === seat)!;
}

function completeNight(machine: RoundMachine, room: RoomRecord, target: PlayerRecord | null): void {
  machine.advanceAudio(room);
  machine.advanceAudio(room);
  const players = [...room.players.values()];
  for (const wolf of players.filter((player) => player.alive && player.role === "wolf")) {
    machine.submitWolfAction(room, wolf.id, target?.seat ?? null);
  }
  machine.timeout(room);
  machine.advanceAudio(room);
  machine.advanceAudio(room);
  machine.submitWitchAction(room, players.find((player) => player.role === "witch")!.id, {
    type: "none",
  });
  machine.timeout(room);
  machine.advanceAudio(room);
  machine.advanceAudio(room);
  const seer = players.find((player) => player.role === "seer")!;
  machine.submitSeerAction(
    room,
    seer.id,
    players.find((player) => player.id !== seer.id && player.alive)!.seat,
  );
  machine.timeout(room);
  machine.advanceAudio(room);
  machine.advanceAudio(room);
}

function finishSpeechPhase(machine: RoundMachine, room: RoomRecord, phase: string): void {
  while (room.round?.phase === phase || room.round?.phase === "speech_end_audio") {
    if (room.round.phase === "speech_end_audio") machine.advanceAudio(room);
    else machine.finishSpeech(room, playerAt(room, room.round.speechQueue[0]!).id);
  }
}

describe("round machine", () => {
  it("requires only a full room before starting", () => {
    const rooms = new RoomRepository();
    const room = rooms.create("42", gameConfigSchema.parse({ gameModeId: "standard_6" }));
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    expect(() => machine.start(room)).toThrow("ROOM_NOT_FULL");
    for (let index = 0; index < 6; index += 1) rooms.join("42");
    expect(() => machine.start(room)).not.toThrow();
    expect(room.round?.phase).toBe("night_begin_audio");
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
    expect(room.round?.phase).toBe("wolves_action");
    expect(room.round?.phaseDeadlineAt).toBe(3_000);
    machine.timeout(room);
    expect(room.round?.phase).toBe("wolves_close_audio");
    expect(room.round?.actionTimeoutAnnouncementPhaseId).toBeNull();

    machine.advanceAudio(room);
    machine.advanceAudio(room);
    const witch = players.find((player) => player.role === "witch")!;
    machine.submitWitchAction(room, witch.id, { type: "none" });
    machine.timeout(room);

    machine.advanceAudio(room);
    machine.advanceAudio(room);
    const seer = players.find((player) => player.role === "seer")!;
    const inspected = players.find((player) => player.id !== seer.id && player.alive)!;
    machine.submitSeerAction(room, seer.id, inspected.seat);
    expect(room.round?.seerResults.get(seer.id)).toBe(
      inspected.role === "wolf" ? "wolves" : "good",
    );
    machine.timeout(room);

    machine.advanceAudio(room);
    machine.advanceAudio(room);
    expect(target.alive).toBe(false);
    expect(room.round?.publicDeaths).toEqual([target.seat]);
    expect(room.round?.history).toEqual([{ type: "night", night: 1, deaths: [target.seat] }]);
    expect(room.round?.phase).toBe("day_announcement_audio");
  });

  it("requires the wild child to choose a model and joins wolf actions after the model dies", () => {
    const room = createFullWildChildRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);

    const players = [...room.players.values()];
    const wildChild = players.find((player) => player.role === "wild_child")!;
    const model = players.find((player) => player.role === "villager")!;
    const other = players.find((player) => player.id !== wildChild.id)!;

    expect(room.round?.phase).toBe("night_begin_audio");
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("wild_child_open_audio");
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("wild_child_choice");
    expect(projectForPlayer(room, wildChild).self.selectableTargets).toHaveLength(5);
    expect(projectForPlayer(room, other).self.selectableTargets).toEqual([]);
    expect(() => machine.submitWildChildChoice(room, wildChild.id, wildChild.seat)).toThrow(
      "INVALID_TARGET",
    );

    machine.submitWildChildChoice(room, wildChild.id, model.seat);
    expect(room.round?.phase).toBe("wild_child_close_audio");
    expect(projectForPlayer(room, wildChild).self.wildChild).toEqual({
      modelSeat: model.seat,
      turned: false,
    });
    expect(JSON.stringify(projectForPlayer(room, other))).not.toContain('"modelSeat"');

    model.alive = false;
    model.deathCauses = ["exile"];
    expect(projectForPlayer(room, wildChild).self.wildChild?.turned).toBe(true);

    machine.advanceAudio(room);
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("wolves_action");
    expect(projectForPlayer(room, wildChild).self.selectableTargets).toHaveLength(5);

    const activeWolves = players.filter(
      (player) => player.alive && (player.role === "wolf" || player.role === "wild_child"),
    );
    for (const wolf of activeWolves) machine.submitWolfAction(room, wolf.id, null);
    expect(room.round?.roleActionComplete).toBe(true);
  });

  it("recomputes victory after a model dies and the wild child changes camp", () => {
    const room = createFullWildChildRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);

    const players = [...room.players.values()];
    const wildChild = players.find((player) => player.role === "wild_child")!;
    const wolves = players.filter((player) => player.role === "wolf");
    machine.advanceAudio(room);
    machine.advanceAudio(room);
    machine.submitWildChildChoice(room, wildChild.id, wolves[0]!.seat);

    room.round!.phase = "seer_close_audio";
    room.round!.wolfTarget = wolves[0]!.seat;
    room.round!.pendingDeaths = [{ seat: wolves[1]!.seat, cause: "witch_poison" }];
    machine.advanceAudio(room);

    expect(wolves.every((wolf) => !wolf.alive)).toBe(true);
    expect(projectForPlayer(room, wildChild).self.wildChild?.turned).toBe(true);
    expect(room.round?.winner).toBeNull();
    expect(room.status).toBe("playing");
    expect(room.round?.phase).toBe("day_announcement_audio");
  });

  it("runs reviver and fox before their dependent night actions and reverses the seer result", () => {
    const room = createFullSpecialRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    const players = [...room.players.values()];
    const reviver = players.find((player) => player.role === "reviver")!;
    const fox = players.find((player) => player.role === "fox")!;
    const witch = players.find((player) => player.role === "witch")!;
    const seer = players.find((player) => player.role === "seer")!;
    const wolves = players.filter(
      (player) => player.role === "wolf" || player.role === "white_wolf",
    );

    room.round!.nightNumber = 2;
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("reviver_open_audio");
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("reviver_action");
    machine.submitReviverAction(room, reviver.id, null);
    machine.timeout(room);
    expect(room.round?.phase).toBe("reviver_close_audio");
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("wolves_open_audio");
    machine.advanceAudio(room);
    for (const wolf of wolves) machine.submitWolfAction(room, wolf.id, fox.seat);
    machine.timeout(room);
    machine.advanceAudio(room);
    machine.advanceAudio(room);
    machine.submitWitchAction(room, witch.id, { type: "none" });
    machine.timeout(room);
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("fox_open_audio");
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("fox_action");
    machine.submitFoxAction(room, fox.id, wolves[0]!.seat);
    machine.timeout(room);
    expect(room.round?.phase).toBe("fox_close_audio");
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("seer_open_audio");
    machine.advanceAudio(room);
    machine.submitSeerAction(room, seer.id, wolves[0]!.seat);

    expect(room.round?.seerResults.get(seer.id)).toBe("good");
    expect(room.round?.foxSuccessfulReversals).toBe(1);
    machine.timeout(room);
    machine.advanceAudio(room);
    machine.advanceAudio(room);
    expect(fox.alive).toBe(true);
    expect(room.round?.history.at(-1)).toEqual({ type: "night", night: 2, deaths: [] });
  });

  it("skips the reviver voice and action on the first night", () => {
    const room = createFullSpecialRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);

    machine.advanceAudio(room);

    expect(room.round?.phase).toBe("wolves_open_audio");
  });

  it("revives a dead wolf with skills disabled while preserving its wolf action", () => {
    const room = createFullSpecialRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    const players = [...room.players.values()];
    const reviver = players.find((player) => player.role === "reviver")!;
    const wolf = players.find((player) => player.role === "wolf")!;
    const whiteWolf = players.find((player) => player.role === "white_wolf")!;
    wolf.alive = false;
    wolf.deathCauses = ["exile"];

    room.round!.nightNumber = 2;
    machine.advanceAudio(room);
    machine.advanceAudio(room);
    machine.submitReviverAction(room, reviver.id, wolf.seat);
    expect(wolf.alive).toBe(false);
    expect(wolf.skillsDisabled).toBe(false);
    expect(room.round?.reviverUsed).toBe(true);
    expect(projectForPlayer(room, reviver).self.reviver).toEqual({ available: false });
    expect(room.round?.history).toEqual([]);

    room.round!.phase = "seer_close_audio";
    machine.advanceAudio(room);

    expect(wolf.alive).toBe(true);
    expect(wolf.skillsDisabled).toBe(true);
    expect(room.round?.phase).toBe("day_announcement_audio");
    expect(room.round?.history.at(-1)).toEqual({ type: "revival", night: 2, seat: wolf.seat });

    room.round!.phase = "vote_round_1";
    expect(projectForPlayer(room, wolf).self.selectableTargets).toHaveLength(7);
    machine.submitVote(room, wolf.id, whiteWolf.seat);
    expect(room.round!.votes.get(wolf.id)).toBe(whiteWolf.seat);

    room.round!.phase = "wolves_action";
    expect(projectForPlayer(room, wolf).self.selectableTargets).toHaveLength(7);
    machine.submitWolfAction(room, wolf.id, null);
    machine.submitWolfAction(room, whiteWolf.id, null);
    expect(room.round?.roleActionComplete).toBe(true);
  });

  it("lets the white wolf explode without last words and immediately starts the next night", () => {
    const room = createFullSpecialRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    const players = [...room.players.values()];
    const whiteWolf = players.find((player) => player.role === "white_wolf")!;
    const target = players.find((player) => player.role === "villager")!;
    room.round!.phase = "day_speech";

    machine.submitWhiteWolfExplosion(room, whiteWolf.id, target.seat);

    expect(whiteWolf.alive).toBe(false);
    expect(target.alive).toBe(false);
    expect(room.round?.phase).toBe("white_wolf_result_audio");
    machine.advanceAudio(room);
    expect(room.round?.nightNumber).toBe(2);
    expect(room.round?.phase).toBe("night_begin_audio");
    expect(room.round?.history.at(-1)).toEqual({
      type: "white_wolf",
      day: 1,
      whiteWolf: whiteWolf.seat,
      target: target.seat,
    });
  });

  it("awards the living fox the sole win after a successful reversal", () => {
    const room = createFullSpecialRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    const players = [...room.players.values()];
    const wolf = players.find((player) => player.role === "wolf")!;
    const whiteWolf = players.find((player) => player.role === "white_wolf")!;
    room.round!.foxSuccessfulReversals = 1;
    room.round!.phase = "day_speech";

    machine.submitWhiteWolfExplosion(room, whiteWolf.id, wolf.seat);

    expect(room.status).toBe("playing");
    expect(room.round?.phase).toBe("white_wolf_result_audio");
    machine.advanceAudio(room);
    expect(room.status).toBe("round_ended");
    expect(room.round?.phase).toBe("round_ended");
    expect(room.round?.winner).toBe("fox");
  });

  it("skips first-night last words whenever poison is among the death causes", () => {
    const room = createFullRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    const victim = [...room.players.values()][0]!;
    victim.alive = false;
    victim.deathCauses = ["wolf_attack", "witch_poison"];
    room.round!.phase = "day_announcement_audio";
    room.round!.latestDeaths = [victim.seat];

    machine.advanceAudio(room);

    expect(room.round?.lastWordsQueue).toEqual([]);
    expect(room.round?.phase).toBe("day_speech");
  });

  it("allows later non-poison deaths to leave last words in greedy mode", () => {
    const rooms = new RoomRepository();
    const room = rooms.create(
      "42",
      gameConfigSchema.parse({ gameModeId: "standard_6", lastWordsMode: "greedy" }),
    );
    for (let index = 0; index < 6; index += 1) rooms.join("42");
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    const victim = [...room.players.values()][0]!;
    victim.alive = false;
    victim.deathCauses = ["wolf_attack"];
    room.round!.nightNumber = 2;
    room.round!.phase = "day_announcement_audio";
    room.round!.latestDeaths = [victim.seat];

    machine.advanceAudio(room);

    expect(room.round?.lastWordsQueue).toEqual([victim.seat]);
    expect(room.round?.phase).toBe("last_words");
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

  it("uses the same short randomized tail when a role is dead", () => {
    const room = createFullRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    const witch = [...room.players.values()].find((player) => player.role === "witch")!;
    witch.alive = false;
    machine.advanceAudio(room);
    machine.advanceAudio(room);
    machine.timeout(room);
    machine.advanceAudio(room);
    machine.advanceAudio(room);

    expect(room.round?.phase).toBe("witch_action");
    expect(room.round?.roleActionComplete).toBe(true);
    expect(room.round?.phaseDeadlineAt).toBe(3_000);
    machine.timeout(room);
    expect(room.round?.phase).toBe("witch_close_audio");
  });

  it("marks only a genuine role-action timeout for announcement", () => {
    const room = createFullRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    machine.advanceAudio(room);
    machine.advanceAudio(room);

    machine.timeout(room);

    expect(room.round?.phase).toBe("wolves_close_audio");
    expect(room.round?.actionTimeoutAnnouncementPhaseId).toBe(room.round?.phaseInstanceId);
  });

  it("runs last words, ordered day speeches, exile, and the next night", () => {
    const room = createFullRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    const villager = [...room.players.values()].find((player) => player.role === "villager")!;
    completeNight(machine, room, villager);

    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("last_words");
    expect(room.round?.speechQueue).toEqual([villager.seat]);
    machine.finishSpeech(room, villager.id);
    expect(room.round?.phase).toBe("speech_end_audio");
    expect(room.round?.phaseDeadlineAt).toBeNull();
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("day_speech");
    expect(room.round?.speechQueue).not.toContain(villager.seat);
    finishSpeechPhase(machine, room, "day_speech");
    expect(room.round?.phase).toBe("vote_round_1");

    const wolf = [...room.players.values()].find(
      (player) => player.alive && player.role === "wolf",
    )!;
    for (const voter of [...room.players.values()].filter((player) => player.alive)) {
      machine.submitVote(room, voter.id, wolf.seat);
    }
    expect(room.round?.history.at(-1)).toEqual({
      type: "vote",
      day: 1,
      round: 1,
      ballots: [...room.players.values()]
        .filter((player) => player.alive || player.id === wolf.id)
        .sort((left, right) => left.seat - right.seat)
        .map((player) => ({ voter: player.seat, target: wolf.seat })),
      tally: [{ target: wolf.seat, count: 5 }],
      result: { kind: "exile", seat: wolf.seat },
    });
    expect(wolf.alive).toBe(false);
    expect(room.round?.phase).toBe("exile_settlement");
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("last_words");
    machine.finishSpeech(room, wolf.id);
    expect(room.round?.phase).toBe("speech_end_audio");
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("night_begin_audio");
    expect(room.round?.nightNumber).toBe(2);

    completeNight(machine, room, null);
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("day_speech");
    expect(room.round?.speechQueue).not.toContain(villager.seat);
    expect(room.round?.speechQueue).not.toContain(wolf.seat);
  });

  it("handles tied votes and a second-round tie without an exile", () => {
    const room = createFullRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    completeNight(machine, room, null);
    machine.advanceAudio(room);
    finishSpeechPhase(machine, room, "day_speech");

    const players = [...room.players.values()].sort((left, right) => left.seat - right.seat);
    for (const [index, voter] of players.entries()) {
      machine.submitVote(room, voter.id, index < 3 ? players[0]!.seat : players[1]!.seat);
    }
    expect(room.round?.history.at(-1)).toMatchObject({
      type: "vote",
      day: 1,
      round: 1,
      tally: [
        { target: players[0]!.seat, count: 3 },
        { target: players[1]!.seat, count: 3 },
      ],
      result: { kind: "tie", seats: [players[0]!.seat, players[1]!.seat] },
    });
    expect(room.round?.phase).toBe("vote_result_audio");
    expect(room.round?.phaseDeadlineAt).toBeNull();
    expect(room.round?.tieCandidates).toEqual([players[0]!.seat, players[1]!.seat]);
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("tie_speech");
    expect(projectForJudge(room).speechPlan).toEqual({ direction: "random", seats: [2, 1] });
    finishSpeechPhase(machine, room, "tie_speech");
    expect(room.round?.phase).toBe("vote_round_2");

    for (const [index, voter] of players.entries()) {
      machine.submitVote(room, voter.id, index < 3 ? players[0]!.seat : players[1]!.seat);
    }
    expect(room.round?.history.at(-1)).toMatchObject({
      type: "vote",
      day: 1,
      round: 2,
      result: { kind: "tie", seats: [players[0]!.seat, players[1]!.seat] },
    });
    expect(room.round?.phase).toBe("vote_result_audio");
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("night_begin_audio");
    expect(players.every((player) => player.alive)).toBe(true);
    completeNight(machine, room, null);
    machine.advanceAudio(room);
    expect(room.round?.speechQueue).toEqual([2, 3, 4, 5, 6, 1]);
    machine.timeout(room);
    machine.advanceAudio(room);
    expect(projectForPlayer(room, players[0]!)).toMatchObject({
      currentSpeakerSeat: 3,
      speechPlan: { seats: [2, 3, 4, 5, 6, 1] },
    });
  });

  it("gives an eligible hunter a private timed shot", () => {
    const room = createFullRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    const hunter = [...room.players.values()].find((player) => player.role === "hunter")!;
    completeNight(machine, room, hunter);
    machine.advanceAudio(room);
    machine.finishSpeech(room, hunter.id);
    expect(room.round?.phase).toBe("speech_end_audio");
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("hunter_action");
    expect(room.round?.phaseDeadlineAt).toBe(31_000);
    expect(projectForPlayer(room, hunter).self.selectableTargets).toHaveLength(5);

    const target = [...room.players.values()].find(
      (player) => player.alive && player.role === "villager",
    )!;
    const other = [...room.players.values()].find(
      (player) => player.alive && player.id !== target.id,
    )!;
    expect(() => machine.submitHunterAction(room, other.id, target.seat)).toThrow(
      "FORBIDDEN_ACTION",
    );
    machine.submitHunterAction(room, hunter.id, target.seat);
    expect(target.alive).toBe(false);
    expect(room.round?.phase).toBe("hunter_result_audio");
    machine.advanceAudio(room);
    expect(room.round?.phase).toBe("last_words");
  });

  it("ends immediately when the last wolf dies and resets a ready next round", () => {
    const room = createFullRoom();
    const machine = new RoundMachine(
      () => 1_000,
      () => 0,
    );
    machine.start(room);
    const wolves = [...room.players.values()].filter((player) => player.role === "wolf");
    completeNight(machine, room, wolves[0]!);
    machine.advanceAudio(room);
    machine.finishSpeech(room, wolves[0]!.id);
    machine.advanceAudio(room);
    finishSpeechPhase(machine, room, "day_speech");
    for (const voter of [...room.players.values()].filter((player) => player.alive)) {
      machine.submitVote(room, voter.id, wolves[1]!.seat);
    }

    expect(room.round?.phase).toBe("exile_settlement");
    machine.advanceAudio(room);
    expect(room.status).toBe("round_ended");
    expect(room.round?.winner).toBe("good");
    expect(projectForJudge(room).players.every((player) => player.role !== undefined)).toBe(true);
    for (const player of room.players.values()) machine.setReady(room, player.id, true);
    machine.start(room);
    expect(room.round?.roundNumber).toBe(2);
    expect([...room.players.values()].every((player) => player.alive && !player.ready)).toBe(true);
  });
});

it("freezes the wild child deadline and assigns a private non-self model on timeout", () => {
  const room = createFullWildChildRoom();
  let now = 0;
  const machine = new RoundMachine(
    () => now,
    () => 0,
  );
  const round = machine.start(room);
  machine.advanceAudio(room);
  machine.advanceAudio(room);
  expect(round.phaseDeadlineAt).toBe(30000);
  now = 10000;
  machine.pause(room);
  now = 50000;
  machine.resume(room);
  expect(round.phaseDeadlineAt).toBe(70000);
  now = 70000;
  machine.timeout(room);
  const players = [...room.players.values()];
  const child = players.find((p) => p.role === "wild_child")!;
  expect(round.wildChildModelSeat).toBe(players.find((p) => p.id !== child.id)!.seat);
  expect(round.phase).toBe("wild_child_close_audio");
  expect(round.actionTimeoutAnnouncementPhaseId).toBe(round.phaseInstanceId);
  for (const p of players)
    if (p !== child) expect(projectForPlayer(room, p).self.wildChild).toBeNull();
  machine.advanceAudio(room);
  expect(round.phase).toBe("wolves_open_audio");
});
