import type {
  ApiError,
  ClientCommand,
  ErrorCode,
  PlayerActionPayload,
  RoomId,
} from "@lrs/protocol";

import { buildAudioTask, buildCountdownTask } from "../audio/task-builder.js";
import { RoomRepositoryError, type RoomRecord, type RoomRepository } from "../room/repository.js";
import { SerialCommandQueue } from "./engine/command-queue.js";
import { DeadlineScheduler } from "./engine/deadline-scheduler.js";
import {
  assertCurrentCommand,
  CommandGuardError,
  CommandResultCache,
} from "./engine/idempotency.js";
import { RoundMachine, RoundMachineError } from "./round-machine.js";

export type GameCommandResult = {
  roomId: RoomId;
  version: number;
  phase: string | null;
  phaseInstanceId: string | null;
  deadlineAt: number | null;
  serverNow: number;
};

export type GameCommandAck = { ok: true; data: GameCommandResult } | { ok: false; error: ApiError };

type RoomRuntime = {
  queue: SerialCommandQueue;
  results: CommandResultCache;
  scheduler: DeadlineScheduler;
  reminderScheduler: DeadlineScheduler;
  startScheduler: DeadlineScheduler;
  releaseScheduler: DeadlineScheduler;
};

type ExecuteOptions = {
  requirePhase?: boolean;
  allowVersionDrift?: boolean;
};

const errorMessages: Record<ErrorCode, string> = {
  INTERNAL_ERROR: "服务器内部错误",
  VALIDATION_ERROR: "请求参数不合法",
  ROUTE_NOT_FOUND: "请求的资源不存在",
  UNAUTHORIZED: "请先登录",
  FORBIDDEN: "当前身份无权执行此操作",
  ROOM_NOT_FOUND: "房间不存在",
  ROOM_ALREADY_EXISTS: "已有活动房间",
  ROOM_FULL: "房间人数已满",
  ROOM_NOT_FULL: "房间人数未满",
  ROOM_ALREADY_STARTED: "游戏已经开始",
  ROOM_CLOSED: "房间已经关闭",
  PLAYER_NOT_FOUND: "该座位没有玩家",
  REMARK_UPDATE_NOT_ALLOWED: "只能在游戏开始前修改备注",
  PLAYER_REMOVAL_NOT_ALLOWED: "游戏进行中，无法移出玩家",
  GAME_NOT_STARTED: "游戏尚未开始",
  INVALID_PHASE: "当前阶段不接受此操作",
  ACTION_ALREADY_SUBMITTED: "本阶段已经提交过操作",
  INVALID_TARGET: "目标不合法",
  INVALID_ACTION: "操作不合法",
  STALE_STATE: "客户端状态已过期，请刷新后重试",
  PLAYERS_NOT_READY: "玩家尚未全部准备",
  INVALID_CREDENTIALS: "用户名或密码错误",
  CONFIRMATION_REQUIRED: "需要二次确认",
  CONFIRMATION_INVALID: "确认已失效",
};

export class GameService {
  readonly #runtimes = new Map<RoomId, RoomRuntime>();
  #broadcast: (room: RoomRecord) => void = () => undefined;

  constructor(
    private readonly rooms: RoomRepository,
    private readonly machine = new RoundMachine(),
    private readonly schedulerFactory: () => DeadlineScheduler = () => new DeadlineScheduler(),
  ) {}

  setBroadcaster(broadcast: (room: RoomRecord) => void): void {
    this.#broadcast = broadcast;
  }

  publishExternalChange(room: RoomRecord): void {
    this.#syncAudio(room);
    this.#reschedule(room);
    this.#broadcast(room);
  }

  start(command: ClientCommand): Promise<GameCommandAck> {
    return this.#execute(command, {}, (room) => {
      if (room.config.hosting === "auto") throw new RoundMachineError("FORBIDDEN_ACTION");
      if (room.config.audioSeats.length && !room.speakerSeat)
        throw new RoundMachineError("PLAYERS_NOT_READY");
      this.#startRound(room);
    });
  }

  #startRound(room: RoomRecord): void {
    this.machine.start(room);
    room.startAt = null;
    room.audio.currentTask = null;
    room.audio.completedPhaseInstanceIds.clear();
    room.audio.errorCode = null;
  }

  #canAutoStart(room: RoomRecord): boolean {
    return (
      room.config.hosting === "auto" &&
      (room.status === "waiting" || room.status === "round_ended") &&
      room.speakerSeat !== null &&
      room.players.size === room.capacity &&
      [...room.players.values()].every((player) => player.online && player.ready)
    );
  }

  #scheduleReleases(room: RoomRecord): void {
    const runtime = this.#runtime(room.roomId);
    runtime.releaseScheduler.cancel();
    const grace =
      room.status === "waiting" ? 30_000 : room.status === "round_ended" ? 60_000 : null;
    const now = Date.now();
    let earliest = Infinity;
    for (const player of room.players.values()) {
      if (grace === null || player.online) {
        player.releaseAt = null;
        continue;
      }
      player.releaseAt ??= now + grace;
      earliest = Math.min(earliest, player.releaseAt);
    }
    if (!Number.isFinite(earliest)) return;
    runtime.releaseScheduler.schedule(earliest, () => {
      void runtime.queue.enqueue(() => {
        if (
          this.rooms.getActive() !== room ||
          (room.status !== "waiting" && room.status !== "round_ended")
        )
          return;
        const now = Date.now();
        for (const player of room.players.values()) {
          if (!player.online && player.releaseAt !== null && player.releaseAt <= now)
            this.rooms.leave(room.roomId, player.id);
        }
        this.#broadcast(room);
      });
    });
  }

  syncHosting(room: RoomRecord): void {
    this.#scheduleReleases(room);
    const runtime = this.#runtime(room.roomId);
    if (room.status === "playing" && room.config.audioSeats.length) {
      if (!room.speakerSeat && room.round?.phase !== "paused") {
        room.waitingForAudio = true;
        this.machine.pause(room);
        this.#reschedule(room);
      } else if (room.speakerSeat && room.waitingForAudio) {
        room.waitingForAudio = false;
        room.audio.errorCode = null;
        this.machine.resume(room);
        this.#reschedule(room);
      }
    }
    if (!this.#canAutoStart(room)) {
      if (room.startAt !== null) {
        runtime.startScheduler.cancel();
        room.startAt = null;
        room.version++;
      }
      return;
    }
    if (room.startAt !== null) return;
    const deadline = Date.now() + 5000;
    room.startAt = deadline;
    room.version++;
    runtime.startScheduler.schedule(deadline, () => {
      void runtime.queue.enqueue(() => {
        if (
          this.rooms.getActive() !== room ||
          room.startAt !== deadline ||
          !this.#canAutoStart(room)
        )
          return;
        this.#startRound(room);
        this.publishExternalChange(room);
      });
    });
  }

  advanceAudio(command: ClientCommand): Promise<GameCommandAck> {
    return this.#execute(command, { requirePhase: true }, (room) => {
      this.machine.advanceAudio(room);
    });
  }

  completeAudio(command: ClientCommand, taskId: string): Promise<GameCommandAck> {
    return this.#execute(command, { requirePhase: true, allowVersionDrift: true }, (room) => {
      const currentTask = room.audio.currentTask;
      if (currentTask === null || currentTask.taskId !== taskId) {
        throw new RoundMachineError("INVALID_PHASE");
      }
      if (room.round?.phase === "paused") throw new RoundMachineError("INVALID_PHASE");
      if (currentTask.blocking) this.machine.advanceAudio(room);
      else room.audio.completedPhaseInstanceIds.add(currentTask.phaseInstanceId);
      room.audio.currentTask = null;
    });
  }

  receiveAudio(command: ClientCommand, taskId: string): Promise<GameCommandAck> {
    return this.#execute(command, { requirePhase: true, allowVersionDrift: true }, (room) => {
      if (room.audio.currentTask?.taskId !== taskId) {
        throw new RoundMachineError("INVALID_PHASE");
      }
    });
  }

  failAudio(
    command: ClientCommand,
    taskId: string,
    errorCode: string,
    withdraw?: () => void,
  ): Promise<GameCommandAck> {
    return this.#execute(command, { requirePhase: true, allowVersionDrift: true }, (room) => {
      const currentTask = room.audio.currentTask;
      if (currentTask === null || currentTask.taskId !== taskId) {
        throw new RoundMachineError("INVALID_PHASE");
      }
      withdraw?.();
      room.audio.errorCode = errorCode;
      if (room.config.audioSeats.length && room.round?.phase !== "paused")
        room.waitingForAudio = true;
      if (room.round?.phase !== "paused") this.machine.pause(room);
    });
  }

  handleJudgeDisconnected(roomId: RoomId): Promise<void> {
    const runtime = this.#runtime(roomId);
    return runtime.queue.enqueue(() => {
      const room = this.rooms.find(roomId);
      if (room === null) return;
      if (room.status === "playing" && room.round?.phase !== "paused") this.machine.pause(room);
      this.#reschedule(room);
      this.#broadcast(room);
    });
  }

  pause(command: ClientCommand): Promise<GameCommandAck> {
    return this.#execute(command, { requirePhase: true }, (room) => {
      this.machine.pause(room);
    });
  }

  resume(command: ClientCommand): Promise<GameCommandAck> {
    return this.#execute(command, { requirePhase: true }, (room) => {
      if (room.config.audioSeats.length && !room.speakerSeat)
        throw new RoundMachineError("PLAYERS_NOT_READY");
      room.audio.errorCode = null;
      this.machine.resume(room);
    });
  }

  submitAction(
    playerId: string,
    command: ClientCommand,
    action: PlayerActionPayload,
  ): Promise<GameCommandAck> {
    return this.#execute(
      command,
      action.type === "remark" ||
        ((action.type === "ready" || action.type === "leave") &&
          command.phaseInstanceId === undefined &&
          this.rooms.find(command.roomId)?.status === "waiting")
        ? { allowVersionDrift: true }
        : { requirePhase: true, allowVersionDrift: true },
      (room) => {
        switch (action.type) {
          case "remark":
            this.rooms.updatePlayerRemark(room.roomId, playerId, action.remark);
            break;
          case "wild_child":
            this.machine.submitWildChildChoice(room, playerId, action.target);
            break;
          case "fox":
            this.machine.submitFoxAction(room, playerId, action.target);
            break;
          case "reviver":
            this.machine.submitReviverAction(room, playerId, action.target);
            break;
          case "white_wolf":
            this.machine.submitWhiteWolfExplosion(room, playerId, action.target);
            break;
          case "wolf":
            this.machine.submitWolfAction(room, playerId, action.target);
            break;
          case "witch":
            this.machine.submitWitchAction(room, playerId, action.action);
            break;
          case "seer":
            this.machine.submitSeerAction(room, playerId, action.target);
            break;
          case "finish_speech":
            this.machine.finishSpeech(room, playerId);
            break;
          case "vote":
            this.machine.submitVote(room, playerId, action.target);
            break;
          case "hunter":
            this.machine.submitHunterAction(room, playerId, action.target);
            break;
          case "ready":
            this.machine.setReady(room, playerId, action.ready);
            break;
          case "leave":
            if (room.status !== "round_ended" && room.status !== "waiting")
              throw new RoundMachineError("INVALID_PHASE");
            if (!room.players.has(playerId)) throw new RoundMachineError("FORBIDDEN_ACTION");
            this.rooms.leave(room.roomId, playerId);
            break;
        }
      },
    );
  }

  dispose(): void {
    for (const runtime of this.#runtimes.values()) {
      runtime.scheduler.cancel();
      runtime.reminderScheduler.cancel();
      runtime.startScheduler.cancel();
      runtime.releaseScheduler.cancel();
    }
    this.#runtimes.clear();
  }

  async #execute(
    command: ClientCommand,
    options: ExecuteOptions,
    mutate: (room: RoomRecord) => void,
  ): Promise<GameCommandAck> {
    const runtime = this.#runtime(command.roomId);
    const cached = runtime.results.get<GameCommandAck>(command.commandId);
    if (cached !== undefined) return cached;

    return runtime.queue.enqueue(() => {
      const queuedCached = runtime.results.get<GameCommandAck>(command.commandId);
      if (queuedCached !== undefined) return queuedCached;

      try {
        const room = this.#requireRoom(command.roomId);
        if (options.requirePhase === true) {
          if (room.round === null) throw new RoundMachineError("GAME_NOT_STARTED");
          assertCurrentCommand({
            currentPhaseInstanceId: room.round.phaseInstanceId,
            commandPhaseInstanceId: command.phaseInstanceId,
            currentVersion: room.version,
            expectedVersion: command.expectedVersion,
            ...(options.allowVersionDrift === undefined
              ? {}
              : { allowVersionDrift: options.allowVersionDrift }),
          });
        } else if (options.allowVersionDrift !== true && command.expectedVersion !== room.version) {
          throw new CommandGuardError("STALE_STATE");
        }

        mutate(room);
        this.#syncAudio(room);
        this.#reschedule(room);
        this.#broadcast(room);
        return runtime.results.record(command.commandId, {
          ok: true,
          data: this.#result(room),
        } satisfies GameCommandAck);
      } catch (error) {
        const apiError = this.#toApiError(error);
        if (apiError === null) throw error;
        return runtime.results.record(command.commandId, {
          ok: false,
          error: apiError,
        } satisfies GameCommandAck);
      }
    });
  }

  #reschedule(room: RoomRecord): void {
    const runtime = this.#runtime(room.roomId);
    runtime.scheduler.cancel();
    runtime.reminderScheduler.cancel();
    const round = room.round;
    if (room.status === "closed" || round === null || round.phaseDeadlineAt === null) return;

    const phaseInstanceId = round.phaseInstanceId;
    const deadlineAt = round.phaseDeadlineAt;
    const reminderAt = deadlineAt - 10_000;
    if (reminderAt > Date.now()) {
      runtime.reminderScheduler.schedule(reminderAt, () => {
        void runtime.queue
          .enqueue(() => {
            const currentRoom = this.rooms.find(room.roomId);
            const currentRound = currentRoom?.round;
            if (
              currentRoom === null ||
              currentRoom === undefined ||
              currentRound == null ||
              currentRound.phaseInstanceId !== phaseInstanceId ||
              currentRound.phaseDeadlineAt !== deadlineAt ||
              currentRoom.audio.currentTask !== null
            ) {
              return;
            }
            const sequence = currentRoom.audio.sequence + 1;
            const task = buildCountdownTask(currentRoom, sequence);
            if (task === null) return;
            currentRoom.audio.sequence = sequence;
            currentRoom.audio.currentTask = task;
            this.#broadcast(currentRoom);
          })
          .catch(() => undefined);
      });
    }
    runtime.scheduler.schedule(deadlineAt, () => {
      void runtime.queue
        .enqueue(() => {
          const currentRoom = this.rooms.find(room.roomId);
          const currentRound = currentRoom?.round;
          if (
            currentRoom === null ||
            currentRoom === undefined ||
            currentRound == null ||
            currentRound.phaseInstanceId !== phaseInstanceId ||
            currentRound.phaseDeadlineAt !== deadlineAt
          ) {
            return;
          }
          this.machine.timeout(currentRoom);
          this.#syncAudio(currentRoom);
          this.#reschedule(currentRoom);
          this.#broadcast(currentRoom);
        })
        .catch(() => undefined);
    });
  }

  #runtime(roomId: RoomId): RoomRuntime {
    let runtime = this.#runtimes.get(roomId);
    if (runtime === undefined) {
      runtime = {
        queue: new SerialCommandQueue(),
        results: new CommandResultCache(),
        scheduler: this.schedulerFactory(),
        reminderScheduler: this.schedulerFactory(),
        startScheduler: this.schedulerFactory(),
        releaseScheduler: this.schedulerFactory(),
      };
      this.#runtimes.set(roomId, runtime);
    }
    return runtime;
  }

  #syncAudio(room: RoomRecord): void {
    const round = room.round;
    if (room.status === "closed" || round === null) {
      room.audio.currentTask = null;
      return;
    }
    if (room.audio.currentTask?.phaseInstanceId === round.phaseInstanceId) return;
    room.audio.currentTask = null;
    if (room.audio.completedPhaseInstanceIds.has(round.phaseInstanceId)) return;
    const sequence = room.audio.sequence + 1;
    const task = buildAudioTask(room, sequence);
    if (task === null) return;
    room.audio.sequence = sequence;
    room.audio.currentTask = task;
  }

  #requireRoom(roomId: RoomId): RoomRecord {
    const room = this.rooms.find(roomId);
    if (room === null) throw new RoomRepositoryError("ROOM_NOT_FOUND");
    return room;
  }

  #result(room: RoomRecord): GameCommandResult {
    return {
      roomId: room.roomId,
      version: room.version,
      phase: room.round?.phase ?? null,
      phaseInstanceId: room.round?.phaseInstanceId ?? null,
      deadlineAt: room.round?.phaseDeadlineAt ?? null,
      serverNow: Date.now(),
    };
  }

  #toApiError(error: unknown): ApiError | null {
    let code: ErrorCode | null = null;
    if (error instanceof CommandGuardError || error instanceof RoomRepositoryError) {
      code = error.code;
    } else if (error instanceof RoundMachineError) {
      if (error.code === "GAME_ALREADY_STARTED") code = "ROOM_ALREADY_STARTED";
      else if (error.code === "FORBIDDEN_ACTION") code = "FORBIDDEN";
      else code = error.code;
    }
    return code === null ? null : { code, message: errorMessages[code] };
  }
}
