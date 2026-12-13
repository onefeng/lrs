import { z } from "zod";

import { GAME_MODE_DEFINITIONS, GAME_MODE_IDS, ROLE_IDS } from "./game-catalog.js";

export { GAME_MODE_DEFINITIONS } from "./game-catalog.js";
export type { GameCapacity, GameModeId, Role } from "./game-catalog.js";

export const roomIdSchema = z.string().regex(/^[1-9][0-9]$/);
export type RoomId = z.infer<typeof roomIdSchema>;

export const seatNumberSchema = z.union([
  z.literal(1),
  z.literal(2),
  z.literal(3),
  z.literal(4),
  z.literal(5),
  z.literal(6),
  z.literal(7),
]);
export type SeatNumber = z.infer<typeof seatNumberSchema>;

export const roleSchema = z.enum(ROLE_IDS);

export const gameModeIdSchema = z.enum(GAME_MODE_IDS);

export const campSchema = z.enum(["wolves", "good", "fox"]);
export type Camp = z.infer<typeof campSchema>;

export const gamePhaseSchema = z.enum([
  "waiting_for_players",
  "dealing",
  "wild_child_open_audio",
  "wild_child_choice",
  "wild_child_close_audio",
  "night_begin_audio",
  "reviver_open_audio",
  "reviver_action",
  "reviver_close_audio",
  "wolves_open_audio",
  "wolves_action",
  "wolves_close_audio",
  "witch_open_audio",
  "witch_action",
  "witch_close_audio",
  "fox_open_audio",
  "fox_action",
  "fox_close_audio",
  "seer_open_audio",
  "seer_action",
  "seer_result_audio",
  "seer_close_audio",
  "night_settlement",
  "day_announcement_audio",
  "last_words",
  "day_speech",
  "speech_end_audio",
  "vote_round_1",
  "tie_speech",
  "vote_round_2",
  "vote_result_audio",
  "exile_settlement",
  "white_wolf_result_audio",
  "hunter_action",
  "hunter_result_audio",
  "victory_settlement",
  "round_ended",
  "paused",
]);
export type GamePhase = z.infer<typeof gamePhaseSchema>;

export const lastWordsModeSchema = z.enum(["standard", "greedy"]);
export type LastWordsMode = z.infer<typeof lastWordsModeSchema>;

export const gameConfigSchema = z
  .object({
    gameModeId: gameModeIdSchema,
    hosting: z.enum(["auto", "manual"]).default("auto"),
    audioSeats: z.array(seatNumberSchema).max(7).default([1, 2]),
    lastWordsMode: lastWordsModeSchema.default("standard"),
    wolvesActionSeconds: z.number().int().positive().default(60),
    witchActionSeconds: z.number().int().positive().default(60),
    seerActionSeconds: z.number().int().positive().default(60),
    foxActionSeconds: z.number().int().positive().default(60),
    reviverActionSeconds: z.number().int().positive().default(60),
    hunterActionSeconds: z.number().int().positive().default(30),
    speechSeconds: z.number().int().positive().default(120),
    voteSeconds: z.number().int().positive().default(30),
  })
  .refine(
    ({ audioSeats, hosting, gameModeId }) =>
      (hosting === "manual" || audioSeats.length > 0) &&
      new Set(audioSeats).size === audioSeats.length &&
      audioSeats.every((seat) => seat <= GAME_MODE_DEFINITIONS[gameModeId].capacity),
  );
export type GameConfig = z.infer<typeof gameConfigSchema>;
