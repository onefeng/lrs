import { randomInt, randomUUID } from "node:crypto";

import type { GamePhase, SeatNumber } from "@lrs/protocol";
import {
  applyDeaths,
  dealRoles,
  determineWinner,
  inspectPlayer,
  resolveWitchAction,
  resolveWolfVotes,
  type GamePlayer,
  type RandomIndex,
  type WitchAction,
} from "@lrs/game-core";

import { remainingTime, resumedDeadline } from "./engine/deadline-scheduler.js";
import type { RoundState } from "./round-state.js";
import type { PlayerRecord, RoomRecord } from "../room/repository.js";

export class RoundMachine {
  constructor(
    private readonly now: () => number = Date.now,
    private readonly randomIndex: RandomIndex = (maxExclusive) => randomInt(maxExclusive),
  ) {}

  start(room: RoomRecord): RoundState {
    if (room.status !== "waiting" && room.status !== "round_ended") {
      throw new RoundMachineError("GAME_ALREADY_STARTED");
    }
    if (room.players.size !== room.config.capacity) throw new RoundMachineError("ROOM_NOT_FULL");
    if (!room.audioReady) throw new RoundMachineError("AUDIO_NOT_READY");
    if (
      room.status === "round_ended" &&
      [...room.players.values()].some((player) => !player.ready)
    ) {
      throw new RoundMachineError("PLAYERS_NOT_READY");
    }

    const players = [...room.players.values()].sort((left, right) => left.seat - right.seat);
    const roles = dealRoles(
      players.map((player) => player.seat),
      this.randomIndex,
    );
    for (const player of players) {
      player.role = roles.get(player.seat) ?? null;
      player.alive = true;
      player.deathCauses = [];
      player.ready = false;
    }

    const timestamp = this.now();
    const round: RoundState = {
      roundNumber: (room.round?.roundNumber ?? 0) + 1,
      nightNumber: 1,
      phase: "night_begin_audio",
      phaseBeforePause: null,
      phaseInstanceId: randomUUID(),
      phaseStartedAt: timestamp,
      phaseDeadlineAt: null,
      remainingMsWhenPaused: null,
      wolfVotes: new Map(),
      wolfTarget: null,
      wolfAttackPrevented: false,
      witchAction: null,
      witchInventory: {
        antidoteAvailable: true,
        poisonAvailable: true,
        antidoteEverUsed: false,
      },
      seerTarget: null,
      seerResults: new Map(),
      pendingDeaths: [],
      publicDeaths: [],
      winner: null,
    };
    room.round = round;
    room.status = "playing";
    room.version += 1;
    return round;
  }

  advanceAudio(room: RoomRecord): void {
    const round = this.#round(room);
    switch (round.phase) {
      case "night_begin_audio":
        this.#enter(room, "wolves_open_audio");
        break;
      case "wolves_open_audio":
        this.#enterTimed(room, "wolves_action", room.config.wolvesActionSeconds);
        break;
      case "wolves_close_audio":
        this.#enter(room, "witch_open_audio");
        break;
      case "witch_open_audio":
        this.#enterTimed(room, "witch_action", room.config.witchActionSeconds);
        break;
      case "witch_close_audio":
        this.#enter(room, "seer_open_audio");
        break;
      case "seer_open_audio":
        this.#enterTimed(room, "seer_action", room.config.seerActionSeconds);
        break;
      case "seer_result_audio":
        this.#enter(room, "seer_close_audio");
        break;
      case "seer_close_audio":
        this.#enter(room, "night_settlement");
        this.#settleNight(room);
        break;
      default:
        throw new RoundMachineError("INVALID_PHASE");
    }
  }

  submitWolfAction(room: RoomRecord, playerId: string, target: SeatNumber | null): void {
    const round = this.#requirePhase(room, "wolves_action");
    const player = this.#activeRolePlayer(room, playerId, "wolf");
    if (round.wolfVotes.has(player.id)) throw new RoundMachineError("ACTION_ALREADY_SUBMITTED");
    if (target !== null && !this.#aliveSeats(room).has(target)) {
      throw new RoundMachineError("INVALID_TARGET");
    }
    round.wolfVotes.set(player.id, target);
    room.version += 1;
    const aliveWolves = [...room.players.values()].filter(
      (candidate) => candidate.alive && candidate.role === "wolf",
    );
    if (aliveWolves.every((wolf) => round.wolfVotes.has(wolf.id))) this.#finishWolfPhase(room);
  }

  submitWitchAction(room: RoomRecord, playerId: string, action: WitchAction): void {
    const round = this.#requirePhase(room, "witch_action");
    const player = this.#activeRolePlayer(room, playerId, "witch");
    if (round.witchAction !== null) throw new RoundMachineError("ACTION_ALREADY_SUBMITTED");
    let resolution;
    try {
      resolution = resolveWitchAction({
        action,
        inventory: round.witchInventory,
        nightNumber: round.nightNumber,
        witchSeat: player.seat,
        wolfTarget: round.wolfTarget,
        aliveSeats: this.#aliveSeats(room),
      });
    } catch {
      throw new RoundMachineError("INVALID_ACTION");
    }
    round.witchAction = action;
    round.witchInventory = resolution.inventory;
    round.wolfAttackPrevented = resolution.wolfAttackPrevented;
    round.pendingDeaths.push(...resolution.additionalDeaths);
    room.version += 1;
    this.#enter(room, "witch_close_audio");
  }

  submitSeerAction(room: RoomRecord, playerId: string, target: SeatNumber): void {
    const round = this.#requirePhase(room, "seer_action");
    const player = this.#activeRolePlayer(room, playerId, "seer");
    if (round.seerTarget !== null) throw new RoundMachineError("ACTION_ALREADY_SUBMITTED");
    try {
      const result = inspectPlayer(player.seat, target, this.#gamePlayers(room));
      round.seerTarget = target;
      round.seerResults.set(player.id, result);
    } catch {
      throw new RoundMachineError("INVALID_TARGET");
    }
    room.version += 1;
    this.#enter(room, "seer_result_audio");
  }

  timeout(room: RoomRecord): void {
    const round = this.#round(room);
    switch (round.phase) {
      case "wolves_action":
        this.#finishWolfPhase(room);
        break;
      case "witch_action":
        round.witchAction = { type: "none" };
        this.#enter(room, "witch_close_audio");
        break;
      case "seer_action":
        this.#enter(room, "seer_result_audio");
        break;
      default:
        throw new RoundMachineError("INVALID_PHASE");
    }
  }

  pause(room: RoomRecord): void {
    const round = this.#round(room);
    if (round.phase === "paused") return;
    round.phaseBeforePause = round.phase;
    round.remainingMsWhenPaused =
      round.phaseDeadlineAt === null ? null : remainingTime(round.phaseDeadlineAt, this.now());
    round.phase = "paused";
    round.phaseDeadlineAt = null;
    room.version += 1;
  }

  resume(room: RoomRecord): void {
    const round = this.#round(room);
    if (round.phase !== "paused" || round.phaseBeforePause === null) return;
    round.phase = round.phaseBeforePause;
    round.phaseBeforePause = null;
    round.phaseStartedAt = this.now();
    round.phaseDeadlineAt =
      round.remainingMsWhenPaused === null
        ? null
        : resumedDeadline(round.remainingMsWhenPaused, this.now());
    round.remainingMsWhenPaused = null;
    room.version += 1;
  }

  #finishWolfPhase(room: RoomRecord): void {
    const round = this.#round(room);
    const aliveWolves = [...room.players.values()].filter(
      (player) => player.alive && player.role === "wolf",
    );
    round.wolfTarget = resolveWolfVotes(
      aliveWolves.map((wolf) => round.wolfVotes.get(wolf.id) ?? null),
    );
    this.#enter(room, "wolves_close_audio");
  }

  #settleNight(room: RoomRecord): void {
    const round = this.#round(room);
    const deaths = [...round.pendingDeaths];
    if (round.wolfTarget !== null && !round.wolfAttackPrevented) {
      deaths.push({ seat: round.wolfTarget, cause: "wolf_attack" });
    }
    const settled = applyDeaths(this.#gamePlayers(room), deaths);
    for (const state of settled.players) {
      const player = [...room.players.values()].find((candidate) => candidate.seat === state.seat)!;
      player.alive = state.alive;
      player.deathCauses = state.deathCauses;
    }
    round.publicDeaths = settled.newlyDead;
    round.pendingDeaths = [];
    round.winner = determineWinner(settled.players);
    if (round.winner !== null) {
      room.status = "round_ended";
      this.#enter(room, "round_ended");
    } else {
      this.#enter(room, "day_announcement_audio");
    }
  }

  #enter(room: RoomRecord, phase: Exclude<GamePhase, "paused">): void {
    const round = this.#round(room);
    round.phase = phase;
    round.phaseInstanceId = randomUUID();
    round.phaseStartedAt = this.now();
    round.phaseDeadlineAt = null;
    room.version += 1;
  }

  #enterTimed(
    room: RoomRecord,
    phase: "wolves_action" | "witch_action" | "seer_action",
    seconds: number,
  ): void {
    this.#enter(room, phase);
    room.round!.phaseDeadlineAt = this.now() + seconds * 1_000;
  }

  #requirePhase<T extends GamePhase>(room: RoomRecord, phase: T): RoundState & { phase: T } {
    const round = this.#round(room);
    if (round.phase !== phase) throw new RoundMachineError("INVALID_PHASE");
    return round as RoundState & { phase: T };
  }

  #round(room: RoomRecord): RoundState {
    if (room.round === null) throw new RoundMachineError("GAME_NOT_STARTED");
    return room.round;
  }

  #activeRolePlayer(room: RoomRecord, playerId: string, role: PlayerRecord["role"]): PlayerRecord {
    const player = room.players.get(playerId);
    if (player === undefined || !player.alive || player.role !== role) {
      throw new RoundMachineError("FORBIDDEN_ACTION");
    }
    return player;
  }

  #aliveSeats(room: RoomRecord): ReadonlySet<SeatNumber> {
    return new Set(
      [...room.players.values()].filter((player) => player.alive).map((player) => player.seat),
    );
  }

  #gamePlayers(room: RoomRecord): GamePlayer[] {
    return [...room.players.values()].map((player) => {
      if (player.role === null) throw new RoundMachineError("GAME_NOT_STARTED");
      return {
        seat: player.seat,
        role: player.role,
        alive: player.alive,
        deathCauses: [...player.deathCauses],
      };
    });
  }
}

export class RoundMachineError extends Error {
  constructor(
    readonly code:
      | "GAME_ALREADY_STARTED"
      | "GAME_NOT_STARTED"
      | "ROOM_NOT_FULL"
      | "AUDIO_NOT_READY"
      | "PLAYERS_NOT_READY"
      | "INVALID_PHASE"
      | "ACTION_ALREADY_SUBMITTED"
      | "INVALID_TARGET"
      | "INVALID_ACTION"
      | "FORBIDDEN_ACTION",
  ) {
    super(code);
  }
}
