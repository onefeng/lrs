import { z } from "zod";

export const errorCodeSchema = z.enum([
  "INTERNAL_ERROR",
  "VALIDATION_ERROR",
  "ROUTE_NOT_FOUND",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "ROOM_NOT_FOUND",
  "ROOM_ALREADY_EXISTS",
  "ROOM_FULL",
  "ROOM_NOT_FULL",
  "ROOM_ALREADY_STARTED",
  "ROOM_CLOSED",
  "PLAYER_NOT_FOUND",
  "REMARK_UPDATE_NOT_ALLOWED",
  "PLAYER_REMOVAL_NOT_ALLOWED",
  "GAME_NOT_STARTED",
  "INVALID_PHASE",
  "ACTION_ALREADY_SUBMITTED",
  "INVALID_TARGET",
  "INVALID_ACTION",
  "STALE_STATE",
  "PLAYERS_NOT_READY",
  "INVALID_CREDENTIALS",
  "CONFIRMATION_REQUIRED",
  "CONFIRMATION_INVALID",
]);

export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const apiErrorSchema = z.object({
  code: errorCodeSchema,
  message: z.string(),
});

export type ApiError = z.infer<typeof apiErrorSchema>;
