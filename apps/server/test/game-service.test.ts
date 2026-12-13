import { randomUUID } from "node:crypto";

import { afterEach, describe, expect, it, vi } from "vitest";

import { gameConfigSchema, type ClientCommand } from "@lrs/protocol";

import { GameService } from "../src/game/game-service.js";
import { RoundMachine } from "../src/game/round-machine.js";
import { RoomRepository, type RoomRecord } from "../src/room/repository.js";

function createRoom(options: { full?: boolean } = {}): {
  rooms: RoomRepository;
  room: RoomRecord;
} {
  const rooms = new RoomRepository();
  const room = rooms.create(
    "42",
    gameConfigSchema.parse({ gameModeId: "standard_6", hosting: "manual", audioSeats: [] }),
  );
  if (options.full !== false) {
    for (let index = 0; index < 6; index += 1) rooms.join("42");
  }
  return { rooms, room };
}

function command(room: RoomRecord, overrides: Partial<ClientCommand> = {}): ClientCommand {
  return {
    commandId: randomUUID(),
    roomId: room.roomId,
    phaseInstanceId: room.round?.phaseInstanceId,
    expectedVersion: room.version,
    payload: {},
    ...overrides,
  };
}

function deterministicService(rooms: RoomRepository): GameService {
  return new GameService(
    rooms,
    new RoundMachine(
      () => Date.now(),
      () => 0,
    ),
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe("game service", () => {
  it("returns the original result without applying a duplicate command twice", async () => {
    const { rooms, room } = createRoom();
    const service = deterministicService(rooms);
    const start = command(room);

    const first = await service.start(start);
    const versionAfterFirst = room.version;
    const duplicate = await service.start(start);

    expect(first).toEqual(duplicate);
    expect(room.version).toBe(versionAfterFirst);
    expect(room.round?.roundNumber).toBe(1);
    service.dispose();
  });

  it("rejects commands from an old phase instance", async () => {
    const { rooms, room } = createRoom();
    const service = deterministicService(rooms);
    await service.start(command(room));
    const oldPhase = room.round!.phaseInstanceId;
    await service.advanceAudio(command(room));

    const result = await service.advanceAudio(
      command(room, { phaseInstanceId: oldPhase, expectedVersion: room.version }),
    );

    expect(result).toMatchObject({ ok: false, error: { code: "INVALID_PHASE" } });
    service.dispose();
  });

  it("allows wolves using the same phase snapshot to submit serially", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const { rooms, room } = createRoom();
    const service = deterministicService(rooms);
    await service.start(command(room));
    await service.advanceAudio(command(room));
    await service.advanceAudio(command(room));
    const wolves = [...room.players.values()].filter((player) => player.role === "wolf");
    const target = [...room.players.values()].find((player) => player.role !== "wolf")!;
    const sharedVersion = room.version;
    const phaseInstanceId = room.round!.phaseInstanceId;

    const first = await service.submitAction(
      wolves[0]!.id,
      command(room, { expectedVersion: sharedVersion, phaseInstanceId }),
      { type: "wolf", target: target.seat },
    );
    const second = await service.submitAction(
      wolves[1]!.id,
      command(room, { expectedVersion: sharedVersion, phaseInstanceId }),
      { type: "wolf", target: target.seat },
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(room.round?.phase).toBe("wolves_action");
    expect(room.round?.phaseDeadlineAt).toBe(3_000);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(room.round?.phase).toBe("wolves_close_audio");
    service.dispose();
  });

  it("advances a timed phase through the authoritative scheduler", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const { rooms, room } = createRoom();
    const service = deterministicService(rooms);
    await service.start(command(room));
    await service.advanceAudio(command(room));
    await service.advanceAudio(command(room));
    expect(room.round?.phase).toBe("wolves_action");
    expect(room.round?.phaseDeadlineAt).toBe(61_000);

    await vi.advanceTimersByTimeAsync(60_000);

    expect(room.round?.phase).toBe("wolves_close_audio");
    expect(room.round?.phaseDeadlineAt).toBeNull();
    service.dispose();
  });

  it("emits one countdown reminder ten seconds before a timed deadline", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const { rooms, room } = createRoom();
    const service = deterministicService(rooms);
    await service.start(command(room));
    await service.advanceAudio(command(room));
    await service.advanceAudio(command(room));

    await vi.advanceTimersByTimeAsync(49_999);
    expect(room.audio.currentTask).toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(room.audio.currentTask).toMatchObject({
      purpose: "countdown",
      clips: [{ file: "action_time_10s.m4a" }],
    });
    service.dispose();
  });

  it("requires a full room and enforces role authorization", async () => {
    const partial = createRoom({ full: false });
    const partialService = deterministicService(partial.rooms);
    expect(await partialService.start(command(partial.room))).toMatchObject({
      ok: false,
      error: { code: "ROOM_NOT_FULL" },
    });
    partialService.dispose();

    const { rooms, room } = createRoom();
    const service = deterministicService(rooms);
    await service.start(command(room));
    await service.advanceAudio(command(room));
    await service.advanceAudio(command(room));
    const nonWolf = [...room.players.values()].find((player) => player.role !== "wolf")!;
    const result = await service.submitAction(nonWolf.id, command(room), {
      type: "wolf",
      target: null,
    });
    expect(result).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
    service.dispose();
  });

  it("rejects a future player version as stale", async () => {
    const { rooms, room } = createRoom();
    const service = deterministicService(rooms);
    await service.start(command(room));
    await service.advanceAudio(command(room));
    await service.advanceAudio(command(room));
    const wolf = [...room.players.values()].find((player) => player.role === "wolf")!;

    const result = await service.submitAction(
      wolf.id,
      command(room, { expectedVersion: room.version + 1 }),
      { type: "wolf", target: null },
    );

    expect(result).toMatchObject({ ok: false, error: { code: "STALE_STATE" } });
    service.dispose();
  });

  it("lets a player update a public remark only before the game starts", async () => {
    const { rooms, room } = createRoom();
    const service = deterministicService(rooms);
    const player = [...room.players.values()][0]!;

    const updated = await service.submitAction(
      player.id,
      command(room, { expectedVersion: 0, phaseInstanceId: undefined }),
      { type: "remark", remark: "小明" },
    );
    expect(updated.ok).toBe(true);
    expect(player.remark).toBe("小明");

    await service.start(command(room));
    const rejected = await service.submitAction(player.id, command(room), {
      type: "remark",
      remark: "临时改名",
    });
    expect(rejected).toMatchObject({
      ok: false,
      error: { code: "REMARK_UPDATE_NOT_ALLOWED" },
    });
    expect(player.remark).toBe("小明");
    service.dispose();
  });

  it("allows a player to leave and a new player to take the free seat after a round", async () => {
    const { rooms, room } = createRoom();
    const service = deterministicService(rooms);
    await service.start(command(room));
    const leaving = [...room.players.values()][0]!;
    room.status = "round_ended";
    room.round!.phase = "round_ended";

    const result = await service.submitAction(leaving.id, command(room), { type: "leave" });
    expect(result.ok).toBe(true);
    expect(room.players.has(leaving.id)).toBe(false);
    const replacement = rooms.join(room.roomId);
    expect(replacement.seat).toBe(leaving.seat);
    service.dispose();
  });

  it("advances only after the current blocking audio task is acknowledged", async () => {
    const { rooms, room } = createRoom();
    const service = deterministicService(rooms);
    await service.start(command(room));
    const openingTask = room.audio.currentTask!;
    expect(openingTask.blocking).toBe(true);
    expect(room.round?.phase).toBe("night_begin_audio");

    const staleTask = await service.completeAudio(command(room), randomUUID());
    expect(staleTask).toMatchObject({ ok: false, error: { code: "INVALID_PHASE" } });
    expect(room.round?.phase).toBe("night_begin_audio");

    const completed = await service.completeAudio(command(room), openingTask.taskId);
    expect(completed.ok).toBe(true);
    expect(room.round?.phase).toBe("wolves_open_audio");
    expect(room.audio.currentTask?.taskId).not.toBe(openingTask.taskId);
    service.dispose();
  });

  it("pauses and revokes readiness after an audio failure", async () => {
    const { rooms, room } = createRoom();
    const service = deterministicService(rooms);
    await service.start(command(room));
    const openingTask = room.audio.currentTask!;
    const failureCommand = command(room);
    expect(openingTask.phaseInstanceId).toBe(failureCommand.phaseInstanceId);

    const failed = await service.failAudio(failureCommand, openingTask.taskId, "MEDIA_ERROR");

    expect(failed.ok).toBe(true);
    expect(room.round?.phase).toBe("paused");
    expect(room.audio.errorCode).toBe("MEDIA_ERROR");
    expect(room.audio.currentTask?.taskId).toBe(openingTask.taskId);

    const resumed = await service.resume(command(room));
    expect(resumed.ok).toBe(true);
    expect(room.round?.phase).toBe("night_begin_audio");
    expect(room.audio.errorCode).toBeNull();
    expect(room.audio.currentTask?.taskId).toBe(openingTask.taskId);
    service.dispose();
  });
});

it("preserves blocking audio after rejected starts and late completions during pause", async () => {
  const { rooms, room } = createRoom();
  const service = deterministicService(rooms);
  await service.start(command(room));
  const task = room.audio.currentTask!;
  expect(await service.start(command(room))).toMatchObject({
    ok: false,
    error: { code: "ROOM_ALREADY_STARTED" },
  });
  expect(room.audio.currentTask).toBe(task);
  await service.pause(command(room));
  expect(await service.completeAudio(command(room), task.taskId)).toMatchObject({
    ok: false,
    error: { code: "INVALID_PHASE" },
  });
  expect(room.audio.currentTask).toBe(task);
  await service.resume(command(room));
  expect((await service.completeAudio(command(room), task.taskId)).ok).toBe(true);
  expect(room.round?.phase).toBe("wolves_open_audio");
  service.dispose();
});

it("requires five uninterrupted seconds of readiness, presence and audio on every automatic round", async () => {
  vi.useFakeTimers();
  const rooms = new RoomRepository();
  const room = rooms.create("42", gameConfigSchema.parse({ gameModeId: "standard_5" }));
  const service = deterministicService(rooms);
  service.setBroadcaster((current) => service.syncHosting(current));
  for (let n = 0; n < 5; n++) rooms.join("42");
  for (const player of room.players.values()) {
    player.online = true;
    await service.submitAction(player.id, command(room), { type: "ready", ready: true });
  }
  expect(room.startAt).toBeNull();
  expect(await service.start(command(room))).toMatchObject({
    ok: false,
    error: { code: "FORBIDDEN" },
  });
  room.speakerSeat = 1;
  service.syncHosting(room);
  await vi.advanceTimersByTimeAsync(4999);
  const first = [...room.players.values()][0]!;
  first.online = false;
  service.syncHosting(room);
  expect(room.startAt).toBeNull();
  first.online = true;
  service.syncHosting(room);
  await vi.advanceTimersByTimeAsync(4999);
  expect(room.status).toBe("waiting");
  await vi.advanceTimersByTimeAsync(1);
  expect(room.status).toBe("playing");
  expect(first.ready).toBe(false);
  room.status = "round_ended";
  room.round!.phase = "round_ended";
  for (const player of room.players.values())
    await service.submitAction(player.id, command(room), { type: "ready", ready: true });
  await vi.advanceTimersByTimeAsync(5000);
  expect(room.round?.roundNumber).toBe(2);
  service.dispose();
});

it("reclaims offline seats only outside play and resets the grace period after reconnect", async () => {
  vi.useFakeTimers();
  const { rooms, room } = createRoom({ full: false });
  const service = deterministicService(rooms);
  service.setBroadcaster((current) => service.syncHosting(current));
  const join = rooms.join(room.roomId);
  const player = rooms.findPlayerByToken(join.resumeToken)!.player;
  const online = (value: boolean) => {
    rooms.setPlayerOnline(room.roomId, player.id, value);
    service.syncHosting(room);
  };
  online(true);
  player.ready = true;
  online(false);
  expect(player.ready).toBe(false);
  await vi.advanceTimersByTimeAsync(29999);
  online(true);
  await vi.advanceTimersByTimeAsync(30001);
  expect(rooms.findPlayerByToken(join.resumeToken)).not.toBeNull();
  online(false);
  await vi.advanceTimersByTimeAsync(30000);
  expect(rooms.findPlayerByToken(join.resumeToken)).toBeNull();
  expect(rooms.join(room.roomId).seat).toBe(join.seat);
  service.syncHosting(room);
  room.status = "playing";
  service.syncHosting(room);
  await vi.advanceTimersByTimeAsync(90000);
  expect(room.players.size).toBe(1);
  room.status = "round_ended";
  service.syncHosting(room);
  await vi.advanceTimersByTimeAsync(59999);
  expect(room.players.size).toBe(1);
  await vi.advanceTimersByTimeAsync(1);
  expect(room.players.size).toBe(0);
  service.dispose();
});
