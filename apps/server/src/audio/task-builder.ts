import { randomUUID } from "node:crypto";

import type { AudioTask, SeatNumber } from "@lrs/protocol";

import type { AudioAssetFile } from "./manifest.js";
import type { RoomRecord } from "../room/repository.js";

export function buildAudioTask(room: RoomRecord, sequence: number): AudioTask | null {
  const built = buildPhaseAudioTask(room, sequence);
  const round = room.round;
  if (
    built === null ||
    round === null ||
    round.actionTimeoutAnnouncementPhaseId !== round.phaseInstanceId
  ) {
    return built;
  }
  return {
    ...built,
    clips: [{ file: "action_time_end.m4a" }, ...built.clips],
  };
}

function buildPhaseAudioTask(room: RoomRecord, sequence: number): AudioTask | null {
  const round = room.round;
  if (round === null) return null;
  const playerClip = (seat: SeatNumber): AudioAssetFile => `player_${seat}.m4a`;
  const speaker = round.speechQueue[0];
  const latestHistory = round.history.at(-1);

  switch (round.phase) {
    case "night_begin_audio":
      return task(
        round.phaseInstanceId,
        sequence,
        round.nightNumber === 1
          ? ["game_start.m4a", "night_begin.m4a", "night_begin.m4a"]
          : ["night_begin.m4a", "night_begin.m4a"],
        "phase_open",
        true,
      );
    case "wild_child_open_audio":
      return task(
        round.phaseInstanceId,
        sequence,
        ["wild_child_open.m4a", "wild_child_action.m4a"],
        "phase_open",
        true,
      );
    case "wild_child_close_audio":
      return task(round.phaseInstanceId, sequence, ["wild_child_close.m4a"], "phase_close", true);
    case "reviver_open_audio":
      return task(
        round.phaseInstanceId,
        sequence,
        ["reviver_open.m4a", "reviver_action.m4a"],
        "phase_open",
        true,
      );
    case "reviver_close_audio":
      return task(round.phaseInstanceId, sequence, ["reviver_close.m4a"], "phase_close", true);
    case "wolves_open_audio":
      return task(
        round.phaseInstanceId,
        sequence,
        ["wolves_open.m4a", "wolves_action.m4a"],
        "phase_open",
        true,
      );
    case "wolves_close_audio":
      return task(round.phaseInstanceId, sequence, ["wolves_close.m4a"], "phase_close", true);
    case "witch_open_audio":
      return task(
        round.phaseInstanceId,
        sequence,
        ["witch_open.m4a", "witch_action.m4a"],
        "phase_open",
        true,
      );
    case "witch_close_audio":
      return task(round.phaseInstanceId, sequence, ["witch_close.m4a"], "phase_close", true);
    case "fox_open_audio":
      return task(
        round.phaseInstanceId,
        sequence,
        ["fox_open.m4a", "fox_action.m4a"],
        "phase_open",
        true,
      );
    case "fox_close_audio":
      return task(round.phaseInstanceId, sequence, ["fox_close.m4a"], "phase_close", true);
    case "seer_open_audio":
      return task(
        round.phaseInstanceId,
        sequence,
        ["seer_open.m4a", "seer_action.m4a"],
        "phase_open",
        true,
      );
    case "seer_result_audio":
      return task(
        round.phaseInstanceId,
        sequence,
        ["seer_result_ready.m4a"],
        "announcement",
        true,
        2_000,
      );
    case "seer_close_audio":
      return task(round.phaseInstanceId, sequence, ["seer_close.m4a"], "phase_close", true);
    case "day_announcement_audio":
      return task(
        round.phaseInstanceId,
        sequence,
        [
          "day_begin.m4a",
          ...(round.latestDeaths.length === 0
            ? (["night_no_death.m4a"] as AudioAssetFile[])
            : deathAnnouncement(round.latestDeaths, playerClip)),
          ...(round.reviverTarget === null
            ? []
            : (["revived_player_prefix.m4a", playerClip(round.reviverTarget)] as AudioAssetFile[])),
        ],
        "announcement",
        true,
      );
    case "last_words":
      if (speaker === undefined) return null;
      return task(
        round.phaseInstanceId,
        sequence,
        ["prompt_please.m4a", playerClip(speaker), "last_words_suffix.m4a"],
        "announcement",
        false,
      );
    case "day_speech":
      if (speaker === undefined) return null;
      return task(
        round.phaseInstanceId,
        sequence,
        [
          ...(round.speechQueue.length ===
          [...room.players.values()].filter((player) => player.alive).length
            ? (["day_speech_begin.m4a"] as AudioAssetFile[])
            : []),
          "prompt_please.m4a",
          playerClip(speaker),
          "speech_start_suffix.m4a",
        ],
        "announcement",
        false,
      );
    case "speech_end_audio":
      if (round.speechEndContext === "last_words") {
        return task(round.phaseInstanceId, sequence, ["last_words_end.m4a"], "phase_close", true);
      }
      return task(
        round.phaseInstanceId,
        sequence,
        [
          "speech_end.m4a",
          ...(round.speechEndContext === "day_speech" && round.speechQueue.length === 0
            ? (["all_speeches_end.m4a"] as AudioAssetFile[])
            : []),
        ],
        "phase_close",
        true,
      );
    case "tie_speech":
      if (speaker === undefined) return null;
      return task(
        round.phaseInstanceId,
        sequence,
        ["prompt_please.m4a", playerClip(speaker), "speech_start_suffix.m4a"],
        "announcement",
        false,
      );
    case "vote_round_1":
      return task(round.phaseInstanceId, sequence, ["vote_begin.m4a"], "phase_open", false);
    case "vote_round_2":
      return task(round.phaseInstanceId, sequence, ["revote_begin.m4a"], "phase_open", false);
    case "vote_result_audio":
      if (latestHistory?.type !== "vote") return null;
      return task(
        round.phaseInstanceId,
        sequence,
        latestHistory.result.kind === "tie" && latestHistory.round === 1
          ? ["vote_end.m4a", "vote_tie.m4a", "tie_speech_begin.m4a"]
          : latestHistory.result.kind === "tie"
            ? ["vote_end.m4a", "revote_tie_no_exile.m4a"]
            : ["vote_end.m4a", "vote_no_exile.m4a"],
        "announcement",
        true,
      );
    case "exile_settlement":
      if (round.exiledSeat === null) return null;
      return task(
        round.phaseInstanceId,
        sequence,
        ["vote_end.m4a", "exiled_player_prefix.m4a", playerClip(round.exiledSeat)],
        "announcement",
        true,
      );
    case "white_wolf_result_audio":
      if (latestHistory?.type !== "white_wolf") return null;
      return task(
        round.phaseInstanceId,
        sequence,
        ["white_wolf_target_prefix.m4a", playerClip(latestHistory.target)],
        "announcement",
        true,
      );
    case "hunter_action":
      return task(
        round.phaseInstanceId,
        sequence,
        ["hunter_available.m4a", "hunter_action.m4a"],
        "phase_open",
        false,
      );
    case "hunter_result_audio": {
      const target = round.latestDeaths[0];
      if (target === undefined) return null;
      return task(
        round.phaseInstanceId,
        sequence,
        ["hunter_target_prefix.m4a", playerClip(target), "hunter_end.m4a"],
        "announcement",
        true,
      );
    }
    case "round_ended":
      if (round.winner === null) return null;
      return task(
        round.phaseInstanceId,
        sequence,
        [
          round.winner === "good"
            ? "win_good.m4a"
            : round.winner === "wolves"
              ? "win_wolves.m4a"
              : "win_fox.m4a",
        ],
        "announcement",
        false,
      );
    default:
      return null;
  }
}

export function buildCountdownTask(room: RoomRecord, sequence: number): AudioTask | null {
  const round = room.round;
  if (round === null) return null;
  let file: AudioAssetFile | null = null;
  if (
    [
      "reviver_action",
      "wolves_action",
      "witch_action",
      "fox_action",
      "seer_action",
      "hunter_action",
    ].includes(round.phase)
  ) {
    file = "action_time_10s.m4a";
  } else if (round.phase === "last_words") {
    file = "last_words_time_10s.m4a";
  } else if (round.phase === "day_speech" || round.phase === "tie_speech") {
    file = "speech_time_10s.m4a";
  } else if (round.phase === "vote_round_1" || round.phase === "vote_round_2") {
    file = "vote_time_10s.m4a";
  }
  return file === null ? null : task(round.phaseInstanceId, sequence, [file], "countdown", false);
}

function deathAnnouncement(
  seats: readonly SeatNumber[],
  playerClip: (seat: SeatNumber) => AudioAssetFile,
): AudioAssetFile[] {
  const clips: AudioAssetFile[] = ["night_death_prefix.m4a"];
  seats.forEach((seat, index) => {
    if (index === seats.length - 1 && index > 0) clips.push("conjunction_and.m4a");
    clips.push(playerClip(seat));
  });
  return clips;
}

function task(
  phaseInstanceId: string,
  sequence: number,
  files: readonly AudioAssetFile[],
  purpose: AudioTask["purpose"],
  blocking: boolean,
  finalPauseAfterMs?: number,
): AudioTask {
  return {
    taskId: randomUUID(),
    phaseInstanceId,
    sequence,
    clips: files.map((file, index) => ({
      file,
      ...(finalPauseAfterMs !== undefined && index === files.length - 1
        ? { pauseAfterMs: finalPauseAfterMs }
        : {}),
    })),
    purpose,
    blocking,
  };
}
