import { randomInt, randomUUID } from "node:crypto";

import type { GamePhase, SeatNumber } from "@lrs/protocol";
import {
  applyDeaths,
  canHunterShoot,
  canLeaveLastWords,
  dealRoles,
  determineWinner,
  inspectPlayer,
  resolveVote,
  resolveWitchAction,
  resolveWolfVotes,
  shuffle,
  speechOrder,
  validateVoteTarget,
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
    if (room.players.size !== room.capacity) throw new RoundMachineError("ROOM_NOT_FULL");
    if (
      room.status === "round_ended" &&
      [...room.players.values()].some((player) => !player.ready)
    ) {
      throw new RoundMachineError("PLAYERS_NOT_READY");
    }

    const players = [...room.players.values()].sort((left, right) => left.seat - right.seat);
    const roles = dealRoles(
      players.map((player) => player.seat),
      room.config.gameModeId,
      this.randomIndex,
    );
    for (const player of players) {
      player.role = roles.get(player.seat) ?? null;
      player.alive = true;
      player.skillsDisabled = false;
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
      roleActionComplete: false,
      actionTimeoutAnnouncementPhaseId: null,
      wildChildModelSeat: null,
      foxActionSubmitted: false,
      foxTarget: null,
      foxSuccessfulReversals: 0,
      reviverActionSubmitted: false,
      reviverTarget: null,
      reviverUsed: false,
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
      history: [],
      latestDeaths: [],
      lastWordsQueue: [],
      speechQueue: [],
      previousDayFirst: null,
      speechPlan: null,
      speechEndContext: null,
      votes: new Map(),
      voteRound: null,
      tieCandidates: [],
      exiledSeat: null,
      hunterQueue: [],
      postDeathDestination: null,
      winner: null,
    };
    room.round = round;
    room.status = "playing";
    room.version += 1;
    return round;
  }

  submitWildChildChoice(room: RoomRecord, playerId: string, target: SeatNumber): void {
    const round = this.#requirePhase(room, "wild_child_choice");
    const player = this.#activeRolePlayer(room, playerId, "wild_child");
    if (round.wildChildModelSeat !== null) {
      throw new RoundMachineError("ACTION_ALREADY_SUBMITTED");
    }
    if (target === player.seat || !this.#aliveSeats(room).has(target)) {
      throw new RoundMachineError("INVALID_TARGET");
    }
    round.wildChildModelSeat = target;
    this.#enter(room, "wild_child_close_audio");
  }

  advanceAudio(room: RoomRecord): void {
    const round = this.#round(room);
    switch (round.phase) {
      case "night_begin_audio":
        if (
          round.nightNumber === 1 &&
          round.wildChildModelSeat === null &&
          this.#hasWildChild(room)
        ) {
          this.#enter(room, "wild_child_open_audio");
        } else {
          this.#beginNightActions(room);
        }
        break;
      case "wild_child_open_audio":
        this.#enterTimed(room, "wild_child_choice", 30);
        break;
      case "wild_child_close_audio":
        this.#beginNightActions(room);
        break;
      case "reviver_open_audio":
        this.#enterRoleAction(room, "reviver_action", room.config.reviverActionSeconds, "reviver");
        break;
      case "reviver_close_audio":
        this.#enter(room, "wolves_open_audio");
        break;
      case "wolves_open_audio":
        this.#enterRoleAction(room, "wolves_action", room.config.wolvesActionSeconds, "wolf");
        break;
      case "wolves_close_audio":
        this.#enter(room, "witch_open_audio");
        break;
      case "witch_open_audio":
        this.#enterRoleAction(room, "witch_action", room.config.witchActionSeconds, "witch");
        break;
      case "witch_close_audio":
        if (this.#hasRole(room, "fox")) {
          this.#enter(room, "fox_open_audio");
        } else {
          this.#enter(room, "seer_open_audio");
        }
        break;
      case "fox_open_audio":
        this.#enterRoleAction(room, "fox_action", room.config.foxActionSeconds, "fox");
        break;
      case "fox_close_audio":
        this.#enter(room, "seer_open_audio");
        break;
      case "seer_open_audio":
        this.#enterRoleAction(room, "seer_action", room.config.seerActionSeconds, "seer");
        break;
      case "seer_result_audio":
        this.#enter(room, "seer_close_audio");
        break;
      case "seer_close_audio":
        this.#enter(room, "night_settlement");
        this.#settleNight(room);
        break;
      case "day_announcement_audio":
        if (round.winner !== null) {
          room.status = "round_ended";
          this.#enter(room, "round_ended");
        } else {
          this.#beginDeathFollowup(room, "day_speech", round.latestDeaths);
        }
        break;
      case "speech_end_audio":
        this.#continueAfterSpeechEnd(room);
        break;
      case "vote_result_audio":
        this.#continueAfterVoteResult(room);
        break;
      case "hunter_result_audio": {
        if (round.winner !== null) {
          room.status = "round_ended";
          this.#enter(room, "round_ended");
          break;
        }
        const existingHunters = [...round.hunterQueue];
        const destination = round.postDeathDestination ?? "next_night";
        this.#beginDeathFollowup(room, destination, round.latestDeaths, existingHunters);
        break;
      }
      case "exile_settlement":
        if (round.winner !== null) {
          room.status = "round_ended";
          this.#enter(room, "round_ended");
        } else {
          this.#beginDeathFollowup(room, "next_night", round.latestDeaths);
        }
        break;
      case "white_wolf_result_audio":
        if (round.winner !== null) {
          room.status = "round_ended";
          this.#enter(room, "round_ended");
        } else {
          this.#startNextNight(room);
        }
        break;
      default:
        throw new RoundMachineError("INVALID_PHASE");
    }
  }

  submitWolfAction(room: RoomRecord, playerId: string, target: SeatNumber | null): void {
    const round = this.#requirePhase(room, "wolves_action");
    const player = this.#activeWolfPlayer(room, playerId);
    if (round.wolfVotes.has(player.id)) throw new RoundMachineError("ACTION_ALREADY_SUBMITTED");
    if (target !== null && !this.#aliveSeats(room).has(target)) {
      throw new RoundMachineError("INVALID_TARGET");
    }
    round.wolfVotes.set(player.id, target);
    room.version += 1;
    const aliveWolves = [...room.players.values()].filter((candidate) =>
      this.#isActiveWolf(room, candidate),
    );
    if (aliveWolves.every((wolf) => round.wolfVotes.has(wolf.id))) {
      this.#scheduleRoleCompletion(room);
    }
  }

  submitReviverAction(room: RoomRecord, playerId: string, target: SeatNumber | null): void {
    const round = this.#requirePhase(room, "reviver_action");
    this.#activeRolePlayer(room, playerId, "reviver");
    if (round.reviverActionSubmitted) throw new RoundMachineError("ACTION_ALREADY_SUBMITTED");
    if (round.reviverUsed) throw new RoundMachineError("FORBIDDEN_ACTION");
    if (target !== null) {
      const revived = this.#playerBySeat(room, target);
      if (revived.alive) throw new RoundMachineError("INVALID_TARGET");
      round.reviverUsed = true;
      round.reviverTarget = target;
    }
    round.reviverActionSubmitted = true;
    room.version += 1;
    this.#scheduleRoleCompletion(room);
  }

  submitFoxAction(room: RoomRecord, playerId: string, target: SeatNumber | null): void {
    const round = this.#requirePhase(room, "fox_action");
    this.#activeRolePlayer(room, playerId, "fox");
    if (round.foxActionSubmitted) throw new RoundMachineError("ACTION_ALREADY_SUBMITTED");
    if (target !== null && !this.#aliveSeats(room).has(target)) {
      throw new RoundMachineError("INVALID_TARGET");
    }
    round.foxTarget = target;
    round.foxActionSubmitted = true;
    room.version += 1;
    this.#scheduleRoleCompletion(room);
  }

  submitWhiteWolfExplosion(room: RoomRecord, playerId: string, target: SeatNumber): void {
    const round = this.#round(room);
    if (!["day_speech", "tie_speech", "vote_round_1", "vote_round_2"].includes(round.phase)) {
      throw new RoundMachineError("INVALID_PHASE");
    }
    const whiteWolf = this.#activeRolePlayer(room, playerId, "white_wolf");
    if (target === whiteWolf.seat || !this.#aliveSeats(room).has(target)) {
      throw new RoundMachineError("INVALID_TARGET");
    }
    const settled = applyDeaths(this.#gamePlayers(room), [
      { seat: whiteWolf.seat, cause: "white_wolf_explosion" },
      { seat: target, cause: "white_wolf_explosion" },
    ]);
    this.#applyPlayerStates(room, settled.players);
    round.publicDeaths.push(...settled.newlyDead);
    round.latestDeaths = settled.newlyDead;
    round.history.push({
      type: "white_wolf",
      day: round.nightNumber,
      whiteWolf: whiteWolf.seat,
      target,
    });
    round.winner = this.#resolveWinner(room);
    this.#enter(room, "white_wolf_result_audio");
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
    this.#scheduleRoleCompletion(room);
  }

  submitSeerAction(room: RoomRecord, playerId: string, target: SeatNumber): void {
    const round = this.#requirePhase(room, "seer_action");
    const player = this.#activeRolePlayer(room, playerId, "seer");
    if (round.seerTarget !== null) throw new RoundMachineError("ACTION_ALREADY_SUBMITTED");
    try {
      let result = inspectPlayer(player.seat, target, this.#gamePlayers(room));
      if (round.foxActionSubmitted && round.foxTarget === target) {
        result = result === "wolves" ? "good" : "wolves";
        round.foxSuccessfulReversals += 1;
      }
      round.seerTarget = target;
      round.seerResults.set(player.id, result);
    } catch {
      throw new RoundMachineError("INVALID_TARGET");
    }
    room.version += 1;
    this.#scheduleRoleCompletion(room);
  }

  finishSpeech(room: RoomRecord, playerId: string): void {
    const round = this.#round(room);
    if (
      round.phase !== "last_words" &&
      round.phase !== "day_speech" &&
      round.phase !== "tie_speech"
    ) {
      throw new RoundMachineError("INVALID_PHASE");
    }
    const player = room.players.get(playerId);
    if (player === undefined || player.seat !== round.speechQueue[0]) {
      throw new RoundMachineError("FORBIDDEN_ACTION");
    }
    this.#finishCurrentSpeech(room);
  }

  submitVote(room: RoomRecord, playerId: string, target: SeatNumber | null): void {
    const round = this.#round(room);
    if (round.phase !== "vote_round_1" && round.phase !== "vote_round_2") {
      throw new RoundMachineError("INVALID_PHASE");
    }
    const player = room.players.get(playerId);
    if (player === undefined || !player.alive) throw new RoundMachineError("FORBIDDEN_ACTION");
    if (round.votes.has(playerId)) throw new RoundMachineError("ACTION_ALREADY_SUBMITTED");
    try {
      validateVoteTarget(
        target,
        this.#aliveSeats(room),
        round.phase === "vote_round_2" ? new Set(round.tieCandidates) : undefined,
      );
    } catch {
      throw new RoundMachineError("INVALID_TARGET");
    }
    round.votes.set(playerId, target);
    room.version += 1;
    const aliveVoters = [...room.players.values()].filter((candidate) => candidate.alive);
    if (aliveVoters.every((candidate) => round.votes.has(candidate.id))) this.#settleVote(room);
  }

  submitHunterAction(room: RoomRecord, playerId: string, target: SeatNumber | null): void {
    const round = this.#requirePhase(room, "hunter_action");
    const player = room.players.get(playerId);
    if (
      player === undefined ||
      player.seat !== round.hunterQueue[0] ||
      player.skillsDisabled ||
      !canHunterShoot(this.#toGamePlayer(room, player))
    ) {
      throw new RoundMachineError("FORBIDDEN_ACTION");
    }
    if (target !== null && !this.#aliveSeats(room).has(target)) {
      throw new RoundMachineError("INVALID_TARGET");
    }
    this.#finishHunterAction(room, target);
  }

  setReady(room: RoomRecord, playerId: string, ready: boolean): void {
    if (room.status !== "waiting" || room.config.hosting !== "auto")
      this.#requirePhase(room, "round_ended");
    const player = room.players.get(playerId);
    if (player === undefined) throw new RoundMachineError("FORBIDDEN_ACTION");
    if (player.ready !== ready) {
      player.ready = ready;
      room.version += 1;
    }
  }

  timeout(room: RoomRecord): void {
    const round = this.#round(room);
    switch (round.phase) {
      case "wild_child_choice": {
        const child = [...room.players.values()].find((player) => player.role === "wild_child")!;
        const targets = [...this.#aliveSeats(room)].filter((seat) => seat !== child.seat);
        this.submitWildChildChoice(room, child.id, targets[this.randomIndex(targets.length)]!);
        this.#markActionTimeout(room);
        break;
      }
      case "reviver_action": {
        const actionTimedOut = !round.roleActionComplete;
        round.reviverActionSubmitted = true;
        this.#enter(room, "reviver_close_audio");
        if (actionTimedOut) this.#markActionTimeout(room);
        break;
      }
      case "wolves_action": {
        const actionTimedOut = !round.roleActionComplete;
        this.#finishWolfPhase(room);
        if (actionTimedOut) this.#markActionTimeout(room);
        break;
      }
      case "witch_action": {
        const actionTimedOut = !round.roleActionComplete;
        if (!round.roleActionComplete) round.witchAction = { type: "none" };
        this.#enter(room, "witch_close_audio");
        if (actionTimedOut) this.#markActionTimeout(room);
        break;
      }
      case "fox_action": {
        const actionTimedOut = !round.roleActionComplete;
        if (actionTimedOut) {
          round.foxActionSubmitted = true;
          round.foxTarget = null;
        }
        this.#enter(room, "fox_close_audio");
        if (actionTimedOut) this.#markActionTimeout(room);
        break;
      }
      case "seer_action": {
        const actionTimedOut = !round.roleActionComplete;
        this.#enter(room, "seer_result_audio");
        if (actionTimedOut) this.#markActionTimeout(room);
        break;
      }
      case "last_words":
      case "day_speech":
      case "tie_speech":
        this.#finishCurrentSpeech(room);
        break;
      case "vote_round_1":
      case "vote_round_2":
        this.#settleVote(room);
        break;
      case "hunter_action":
        this.#finishHunterAction(room, null);
        this.#markActionTimeout(room);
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
    const aliveWolves = [...room.players.values()].filter((player) =>
      this.#isActiveWolf(room, player),
    );
    round.wolfTarget = resolveWolfVotes(
      aliveWolves.map((wolf) => round.wolfVotes.get(wolf.id) ?? null),
    );
    this.#enter(room, "wolves_close_audio");
  }

  #markActionTimeout(room: RoomRecord): void {
    const round = this.#round(room);
    round.actionTimeoutAnnouncementPhaseId = round.phaseInstanceId;
  }

  #enterRoleAction(
    room: RoomRecord,
    phase: "reviver_action" | "wolves_action" | "witch_action" | "fox_action" | "seer_action",
    seconds: number,
    role: PlayerRecord["role"],
  ): void {
    const round = this.#round(room);
    round.roleActionComplete = false;
    round.actionTimeoutAnnouncementPhaseId = null;
    this.#enterTimed(room, phase, seconds);
    const hasActiveRole = [...room.players.values()].some((player) =>
      role === "wolf"
        ? this.#isActiveWolf(room, player)
        : player.alive &&
          !player.skillsDisabled &&
          player.role === role &&
          (role !== "reviver" || !round.reviverUsed),
    );
    if (!hasActiveRole) this.#scheduleRoleCompletion(room);
  }

  #scheduleRoleCompletion(room: RoomRecord): void {
    const round = this.#round(room);
    if (round.roleActionComplete) return;
    round.roleActionComplete = true;
    round.phaseDeadlineAt = this.now() + 2_000 + this.randomIndex(4_001);
    room.version += 1;
  }

  #settleNight(room: RoomRecord): void {
    const round = this.#round(room);
    const deaths = [...round.pendingDeaths];
    if (round.wolfTarget !== null && !round.wolfAttackPrevented) {
      const target = this.#playerBySeat(room, round.wolfTarget);
      if (!(target.role === "fox" && !target.skillsDisabled)) {
        deaths.push({ seat: round.wolfTarget, cause: "wolf_attack" });
      }
    }
    const settled = applyDeaths(this.#gamePlayers(room), deaths);
    for (const state of settled.players) {
      const player = [...room.players.values()].find((candidate) => candidate.seat === state.seat)!;
      player.alive = state.alive;
      player.deathCauses = state.deathCauses;
    }
    round.publicDeaths.push(...settled.newlyDead);
    round.history.push({
      type: "night",
      night: round.nightNumber,
      deaths: [...settled.newlyDead],
    });
    round.latestDeaths = settled.newlyDead;
    round.pendingDeaths = [];
    if (round.reviverTarget !== null) {
      const revived = this.#playerBySeat(room, round.reviverTarget);
      revived.alive = true;
      revived.skillsDisabled = true;
      revived.deathCauses = [];
      round.publicDeaths = round.publicDeaths.filter((seat) => seat !== revived.seat);
      round.history.push({ type: "revival", night: round.nightNumber, seat: revived.seat });
    }
    round.winner = this.#resolveWinner(room);
    if (round.winner !== null && round.reviverTarget === null) {
      room.status = "round_ended";
      this.#enter(room, "round_ended");
    } else {
      this.#enter(room, "day_announcement_audio");
    }
  }

  #beginDeathFollowup(
    room: RoomRecord,
    destination: "day_speech" | "next_night",
    deaths: readonly SeatNumber[],
    carryHunters: readonly SeatNumber[] = [],
  ): void {
    const round = this.#round(room);
    round.postDeathDestination = destination;
    round.lastWordsQueue = deaths.filter((seat) => {
      const player = this.#playerBySeat(room, seat);
      return canLeaveLastWords({
        causes: player.deathCauses,
        nightNumber: round.nightNumber,
        mode: room.config.lastWordsMode,
      });
    });
    round.hunterQueue = [
      ...deaths.filter((seat) => {
        const player = this.#playerBySeat(room, seat);
        return !player.skillsDisabled && canHunterShoot(this.#toGamePlayer(room, player));
      }),
      ...carryHunters,
    ];
    if (round.lastWordsQueue.length > 0) {
      round.speechQueue = [...round.lastWordsQueue];
      this.#enterTimed(room, "last_words", room.config.speechSeconds);
      return;
    }
    this.#continueDeathFollowup(room);
  }

  #continueDeathFollowup(room: RoomRecord): void {
    const round = this.#round(room);
    if (round.hunterQueue.length > 0) {
      this.#enterTimed(room, "hunter_action", room.config.hunterActionSeconds);
      return;
    }
    const destination = round.postDeathDestination;
    round.postDeathDestination = null;
    if (destination === "day_speech") this.#startDaySpeech(room);
    else this.#startNextNight(room);
  }

  #startDaySpeech(room: RoomRecord): void {
    const round = this.#round(room);
    round.speechPlan = speechOrder(
      this.#gamePlayers(room),
      round.previousDayFirst,
      this.randomIndex,
    );
    round.speechQueue = [...round.speechPlan.seats];
    round.previousDayFirst = round.speechQueue[0] ?? null;
    if (round.speechQueue.length === 0) {
      this.#startVote(room, 1);
      return;
    }
    this.#enterTimed(room, "day_speech", room.config.speechSeconds);
  }

  #finishCurrentSpeech(room: RoomRecord): void {
    const round = this.#round(room);
    const phase = round.phase as "last_words" | "day_speech" | "tie_speech";
    round.speechEndContext = phase;
    round.speechQueue.shift();
    this.#enter(room, "speech_end_audio");
  }

  #continueAfterSpeechEnd(room: RoomRecord): void {
    const round = this.#round(room);
    const phase = round.speechEndContext;
    if (phase === null) throw new RoundMachineError("INVALID_PHASE");
    round.speechEndContext = null;
    if (round.speechQueue.length > 0) {
      this.#enterTimed(room, phase, room.config.speechSeconds);
      return;
    }
    if (phase === "last_words") this.#continueDeathFollowup(room);
    else if (phase === "day_speech") this.#startVote(room, 1);
    else this.#startVote(room, 2);
  }

  #startVote(room: RoomRecord, voteRound: 1 | 2): void {
    const round = this.#round(room);
    round.voteRound = voteRound;
    round.votes = new Map();
    this.#enterTimed(
      room,
      voteRound === 1 ? "vote_round_1" : "vote_round_2",
      room.config.voteSeconds,
    );
  }

  #settleVote(room: RoomRecord): void {
    const round = this.#round(room);
    const aliveVoters = [...room.players.values()]
      .filter((player) => player.alive)
      .sort((left, right) => left.seat - right.seat);
    const ballots = aliveVoters.map((player) => ({
      voter: player.seat,
      target: round.votes.get(player.id) ?? null,
    }));
    const result = resolveVote(ballots.map((ballot) => ballot.target));
    const counts = new Map<SeatNumber | null, number>();
    for (const ballot of ballots) {
      counts.set(ballot.target, (counts.get(ballot.target) ?? 0) + 1);
    }
    round.history.push({
      type: "vote",
      day: round.nightNumber,
      round: round.phase === "vote_round_1" ? 1 : 2,
      ballots,
      tally: [...counts.entries()]
        .map(([target, count]) => ({ target, count }))
        .sort((left, right) => (left.target ?? 8) - (right.target ?? 8)),
      result:
        result.kind === "exile"
          ? { kind: "exile", seat: result.seat }
          : result.kind === "tie"
            ? { kind: "tie", seats: [...result.seats] }
            : { kind: "no_exile" },
    });
    if (result.kind === "exile") {
      this.#exile(room, result.seat);
      return;
    }
    if (result.kind === "tie" && round.phase === "vote_round_1") {
      round.tieCandidates = result.seats;
      round.speechPlan = { direction: "random", seats: shuffle(result.seats, this.randomIndex) };
      round.speechQueue = [...round.speechPlan.seats];
      this.#enter(room, "vote_result_audio");
      return;
    }
    this.#enter(room, "vote_result_audio");
  }

  #continueAfterVoteResult(room: RoomRecord): void {
    const round = this.#round(room);
    const latestVote = round.history.at(-1);
    if (latestVote?.type === "vote" && latestVote.round === 1 && latestVote.result.kind === "tie") {
      this.#enterTimed(room, "tie_speech", room.config.speechSeconds);
      return;
    }
    this.#startNextNight(room);
  }

  #exile(room: RoomRecord, seat: SeatNumber): void {
    const round = this.#round(room);
    const settled = applyDeaths(this.#gamePlayers(room), [{ seat, cause: "exile" }]);
    this.#applyPlayerStates(room, settled.players);
    round.exiledSeat = seat;
    round.publicDeaths.push(...settled.newlyDead);
    round.latestDeaths = settled.newlyDead;
    round.winner = this.#resolveWinner(room);
    this.#enter(room, "exile_settlement");
  }

  #finishHunterAction(room: RoomRecord, target: SeatNumber | null): void {
    const round = this.#round(room);
    round.hunterQueue.shift();
    if (target === null) {
      this.#continueDeathFollowup(room);
      return;
    }
    const settled = applyDeaths(this.#gamePlayers(room), [{ seat: target, cause: "hunter_shot" }]);
    this.#applyPlayerStates(room, settled.players);
    round.publicDeaths.push(...settled.newlyDead);
    round.latestDeaths = settled.newlyDead;
    round.winner = this.#resolveWinner(room);
    this.#enter(room, "hunter_result_audio");
  }

  #startNextNight(room: RoomRecord): void {
    const round = this.#round(room);
    round.nightNumber += 1;
    round.roleActionComplete = false;
    round.foxActionSubmitted = false;
    round.foxTarget = null;
    round.reviverActionSubmitted = false;
    round.reviverTarget = null;
    round.wolfVotes = new Map();
    round.wolfTarget = null;
    round.wolfAttackPrevented = false;
    round.witchAction = null;
    round.seerTarget = null;
    round.seerResults = new Map();
    round.pendingDeaths = [];
    round.latestDeaths = [];
    round.lastWordsQueue = [];
    round.speechQueue = [];
    round.speechPlan = null;
    round.speechEndContext = null;
    round.votes = new Map();
    round.voteRound = null;
    round.tieCandidates = [];
    round.exiledSeat = null;
    round.hunterQueue = [];
    round.postDeathDestination = null;
    this.#enter(room, "night_begin_audio");
  }

  #applyPlayerStates(room: RoomRecord, states: readonly GamePlayer[]): void {
    for (const state of states) {
      const player = this.#playerBySeat(room, state.seat);
      player.alive = state.alive;
      player.deathCauses = state.deathCauses;
    }
  }

  #enter(room: RoomRecord, phase: Exclude<GamePhase, "paused">): void {
    const round = this.#round(room);
    round.phase = phase;
    round.phaseInstanceId = randomUUID();
    round.phaseStartedAt = this.now();
    round.phaseDeadlineAt = null;
    if (
      phase !== "reviver_action" &&
      phase !== "wolves_action" &&
      phase !== "witch_action" &&
      phase !== "fox_action" &&
      phase !== "seer_action"
    ) {
      round.roleActionComplete = false;
    }
    room.version += 1;
  }

  #enterTimed(
    room: RoomRecord,
    phase:
      | "wild_child_choice"
      | "reviver_action"
      | "wolves_action"
      | "witch_action"
      | "fox_action"
      | "seer_action"
      | "last_words"
      | "day_speech"
      | "tie_speech"
      | "vote_round_1"
      | "vote_round_2"
      | "hunter_action",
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
    if (player === undefined || !player.alive || player.skillsDisabled || player.role !== role) {
      throw new RoundMachineError("FORBIDDEN_ACTION");
    }
    return player;
  }

  #activeWolfPlayer(room: RoomRecord, playerId: string): PlayerRecord {
    const player = room.players.get(playerId);
    if (player === undefined || !this.#isActiveWolf(room, player)) {
      throw new RoundMachineError("FORBIDDEN_ACTION");
    }
    return player;
  }

  #hasWildChild(room: RoomRecord): boolean {
    return [...room.players.values()].some((player) => player.role === "wild_child");
  }

  #hasRole(room: RoomRecord, role: NonNullable<PlayerRecord["role"]>): boolean {
    return [...room.players.values()].some((player) => player.role === role);
  }

  #beginNightActions(room: RoomRecord): void {
    if (this.#hasRole(room, "reviver") && this.#round(room).nightNumber >= 2) {
      this.#enter(room, "reviver_open_audio");
    } else {
      this.#enter(room, "wolves_open_audio");
    }
  }

  #isActiveWolf(room: RoomRecord, player: PlayerRecord): boolean {
    return player.alive && this.#effectiveCamp(room, player) === "wolves";
  }

  #effectiveCamp(room: RoomRecord, player: PlayerRecord): "wolves" | "good" | "fox" {
    if (player.role === "wolf" || player.role === "white_wolf") return "wolves";
    if (player.role === "fox") return "fox";
    if (player.role !== "wild_child") return "good";
    const modelSeat = room.round?.wildChildModelSeat;
    if (modelSeat === null || modelSeat === undefined) return "good";
    return this.#playerBySeat(room, modelSeat).alive ? "good" : "wolves";
  }

  #resolveWinner(room: RoomRecord): "wolves" | "good" | "fox" | null {
    const baseWinner = determineWinner(this.#gamePlayers(room));
    if (baseWinner === null) return null;
    const foxWins = [...room.players.values()].some(
      (player) =>
        player.role === "fox" && player.alive && this.#round(room).foxSuccessfulReversals > 0,
    );
    return foxWins ? "fox" : baseWinner;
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
        camp: this.#effectiveCamp(room, player),
        alive: player.alive,
        deathCauses: [...player.deathCauses],
      };
    });
  }

  #playerBySeat(room: RoomRecord, seat: SeatNumber): PlayerRecord {
    const player = [...room.players.values()].find((candidate) => candidate.seat === seat);
    if (player === undefined) throw new RoundMachineError("INVALID_TARGET");
    return player;
  }

  #toGamePlayer(room: RoomRecord, player: PlayerRecord): GamePlayer {
    if (player.role === null) throw new RoundMachineError("GAME_NOT_STARTED");
    return {
      seat: player.seat,
      role: player.role,
      camp: this.#effectiveCamp(room, player),
      alive: player.alive,
      deathCauses: [...player.deathCauses],
    };
  }
}

export class RoundMachineError extends Error {
  constructor(
    readonly code:
      | "GAME_ALREADY_STARTED"
      | "GAME_NOT_STARTED"
      | "ROOM_NOT_FULL"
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
