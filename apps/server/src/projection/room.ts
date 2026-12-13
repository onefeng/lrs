import type {
  GameHistoryEntry,
  JudgeRoomView,
  PlayerRoomView,
  PublicRoomView,
} from "@lrs/protocol";
import { visibleWolfTargetForWitch } from "@lrs/game-core";

import type { PlayerRecord, RoomRecord } from "../room/repository.js";

function projectSpeech(room: RoomRecord) {
  const round = room.round;
  if (!round || !["day_speech", "tie_speech", "last_words"].includes(round.phase))
    return { currentSpeakerSeat: null, speechPlan: null };
  const plan = round.phase === "last_words" ? null : round.speechPlan;
  return {
    currentSpeakerSeat: round.speechQueue[0] ?? null,
    speechPlan: plan ? { ...plan, seats: [...plan.seats] } : null,
  };
}

function projectBase(room: RoomRecord): PublicRoomView {
  return {
    roomId: room.roomId,
    status: room.status,
    capacity: room.capacity,
    occupied: room.players.size,
    version: room.version,
  };
}

export function projectForAnonymous(room: RoomRecord): PublicRoomView {
  return projectBase(room);
}

export function projectForJudge(room: RoomRecord): JudgeRoomView {
  const revealRoles = room.status === "round_ended";
  return {
    ...projectBase(room),
    hosting: room.config.hosting,
    audioSeats: [...room.config.audioSeats],
    speakerSeat: room.speakerSeat,
    startAt: room.startAt,
    phase: room.round?.phase ?? null,
    phaseInstanceId: room.round?.phaseInstanceId ?? null,
    deadlineAt: room.round?.phaseDeadlineAt ?? null,
    serverNow: Date.now(),
    paused: room.round?.phase === "paused",
    audioTaskPending: room.audio.currentTask !== null,
    audioError: room.audio.errorCode,
    config: { ...room.config },
    winner: room.round?.winner ?? null,
    ...projectSpeech(room),
    publicDeaths: [...(room.round?.publicDeaths ?? [])],
    history: projectHistory(room),
    players: [...room.players.values()]
      .sort((left, right) => left.seat - right.seat)
      .map((player) => ({
        seat: player.seat,
        remark: player.remark,
        online: player.online,
        ready: player.ready,
        ...(player.releaseAt === null ? {} : { releaseAt: player.releaseAt }),
        alive: player.alive,
        ...(revealRoles && player.role !== null ? { role: player.role } : {}),
      })),
  };
}

export function projectForPlayer(room: RoomRecord, player: PlayerRecord): PlayerRoomView {
  const round = room.round;
  const revealRoles = room.status === "round_ended";
  return {
    ...projectBase(room),
    hosting: room.config.hosting,
    audioSeats: [...room.config.audioSeats],
    speakerSeat: room.speakerSeat,
    startAt: room.startAt,
    self: {
      seat: player.seat,
      remark: player.remark,
      online: player.online,
      ready: player.ready,
      role: player.role,
      alive: player.alive,
      skillsDisabled: player.skillsDisabled,
      actionSubmitted: actionSubmitted(room, player),
      selectedTarget: selectedTarget(room, player),
      selectableTargets: selectableTargets(room, player),
      seerResult: round?.seerResults.get(player.id) ?? null,
      wildChild:
        player.role === "wild_child" && round !== null
          ? {
              modelSeat: round.wildChildModelSeat,
              turned: wildChildTurned(room),
            }
          : null,
      fox:
        player.role === "fox" && round !== null
          ? {
              successfulReversals: round.foxSuccessfulReversals,
              canReverse: player.alive && !player.skillsDisabled,
            }
          : null,
      reviver:
        player.role === "reviver" && round !== null
          ? { available: player.alive && !player.skillsDisabled && !round.reviverUsed }
          : null,
      whiteWolf:
        player.role === "white_wolf" && round !== null
          ? {
              canExplode:
                player.alive &&
                !player.skillsDisabled &&
                ["day_speech", "tie_speech", "vote_round_1", "vote_round_2"].includes(round.phase),
              targets:
                player.alive && !player.skillsDisabled
                  ? [...room.players.values()]
                      .filter((candidate) => candidate.alive && candidate.id !== player.id)
                      .map((candidate) => candidate.seat)
                  : [],
            }
          : null,
      witch:
        player.role === "witch" && round !== null
          ? {
              antidoteAvailable: round.witchInventory.antidoteAvailable,
              poisonAvailable: round.witchInventory.poisonAvailable,
              wolfTarget:
                round.phase === "witch_action" && player.alive && !player.skillsDisabled
                  ? visibleWolfTargetForWitch(round.witchInventory, round.wolfTarget)
                  : null,
              lastAction: round.witchAction?.type ?? null,
            }
          : null,
    },
    phase: round?.phase ?? null,
    phaseInstanceId: round?.phaseInstanceId ?? null,
    deadlineAt: round?.phaseDeadlineAt ?? null,
    serverNow: Date.now(),
    winner: round?.winner ?? null,
    ...projectSpeech(room),
    publicDeaths: [...(round?.publicDeaths ?? [])],
    history: projectHistory(room),
    players: [...room.players.values()]
      .sort((left, right) => left.seat - right.seat)
      .map((candidate) => ({
        seat: candidate.seat,
        remark: candidate.remark,
        alive: candidate.alive,
        online: candidate.online,
        ready: candidate.ready,
        ...(candidate.releaseAt === null ? {} : { releaseAt: candidate.releaseAt }),
        ...(revealRoles && candidate.role !== null ? { role: candidate.role } : {}),
      })),
  };
}

function projectHistory(room: RoomRecord): GameHistoryEntry[] {
  return (room.round?.history ?? []).map((entry) => {
    if (entry.type === "night") return { ...entry, deaths: [...entry.deaths] };
    if (entry.type === "vote") {
      return {
        ...entry,
        ballots: entry.ballots.map((ballot) => ({ ...ballot })),
        tally: entry.tally.map((item) => ({ ...item })),
        result:
          entry.result.kind === "tie"
            ? { ...entry.result, seats: [...entry.result.seats] }
            : { ...entry.result },
      };
    }
    return { ...entry };
  });
}

function actionSubmitted(room: RoomRecord, player: PlayerRecord): boolean {
  const round = room.round;
  if (round === null) return false;
  if (round.phase === "wild_child_choice" && player.role === "wild_child") {
    return round.wildChildModelSeat !== null;
  }
  if (round.phase === "wolves_action" && isWolfCampPlayer(room, player)) {
    return round.wolfVotes.has(player.id);
  }
  if (round.phase === "witch_action" && player.role === "witch") return round.witchAction !== null;
  if (round.phase === "fox_action" && player.role === "fox") return round.foxActionSubmitted;
  if (round.phase === "reviver_action" && player.role === "reviver") {
    return round.reviverActionSubmitted;
  }
  if (round.phase === "seer_action" && player.role === "seer") return round.seerTarget !== null;
  if (round.phase === "vote_round_1" || round.phase === "vote_round_2") {
    return round.votes.has(player.id);
  }
  return false;
}

function selectedTarget(
  room: RoomRecord,
  player: PlayerRecord,
): PlayerRoomView["self"]["selectedTarget"] {
  const round = room.round;
  if (round === null) return null;
  if (round.phase === "wild_child_choice" && player.role === "wild_child") {
    return round.wildChildModelSeat;
  }
  if (round.phase === "fox_action" && player.role === "fox") return round.foxTarget;
  if (round.phase === "reviver_action" && player.role === "reviver") return round.reviverTarget;
  if (round.phase === "vote_round_1" || round.phase === "vote_round_2") {
    return round.votes.get(player.id) ?? null;
  }
  if (round.phase === "wolves_action" && isWolfCampPlayer(room, player)) {
    return round.wolfVotes.get(player.id) ?? null;
  }
  if (
    (round.phase === "seer_action" || round.phase === "seer_result_audio") &&
    player.role === "seer"
  ) {
    return round.seerTarget;
  }
  if (
    round.phase === "witch_action" &&
    player.role === "witch" &&
    round.witchAction?.type === "poison"
  ) {
    return round.witchAction.target;
  }
  return null;
}

function selectableTargets(
  room: RoomRecord,
  player: PlayerRecord,
): PlayerRoomView["self"]["selectableTargets"] {
  const round = room.round;
  if (round === null) return [];
  const aliveSeats = [...room.players.values()]
    .filter((candidate) => candidate.alive)
    .map((candidate) => candidate.seat);
  if (round.phase === "wild_child_choice" && player.role === "wild_child") {
    return aliveSeats.filter((seat) => seat !== player.seat);
  }
  if (round.phase === "hunter_action" && round.hunterQueue[0] === player.seat) return aliveSeats;
  if (!player.alive) return [];
  if (round.phase === "vote_round_1") return aliveSeats;
  if (round.phase === "vote_round_2") {
    return aliveSeats.filter((seat) => round.tieCandidates.includes(seat));
  }
  if (round.phase === "wolves_action" && isWolfCampPlayer(room, player)) return aliveSeats;
  if (player.skillsDisabled) return [];
  if (round.phase === "witch_action" && player.role === "witch") return aliveSeats;
  if (round.phase === "seer_action" && player.role === "seer") {
    return aliveSeats.filter((seat) => seat !== player.seat);
  }
  if (round.phase === "fox_action" && player.role === "fox") return aliveSeats;
  if (round.phase === "reviver_action" && player.role === "reviver") {
    return [...room.players.values()]
      .filter((candidate) => !candidate.alive)
      .map((candidate) => candidate.seat);
  }
  return [];
}

function wildChildTurned(room: RoomRecord): boolean {
  const modelSeat = room.round?.wildChildModelSeat;
  if (modelSeat === null || modelSeat === undefined) return false;
  return [...room.players.values()].some(
    (candidate) => candidate.seat === modelSeat && !candidate.alive,
  );
}

function isWolfCampPlayer(room: RoomRecord, player: PlayerRecord): boolean {
  return (
    player.role === "wolf" ||
    player.role === "white_wolf" ||
    (player.role === "wild_child" && wildChildTurned(room))
  );
}
