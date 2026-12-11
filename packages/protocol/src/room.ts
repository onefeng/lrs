import { z } from "zod";

import { gameConfigSchema, roomIdSchema, seatNumberSchema } from "./game.js";
import type { Role } from "./game.js";

export const createRoomSchema = z.object({
  roomId: roomIdSchema,
  config: gameConfigSchema,
});

export type CreateRoomInput = z.infer<typeof createRoomSchema>;

export const joinRoomSchema = z.object({
  roomId: roomIdSchema,
});

export type JoinRoomInput = z.infer<typeof joinRoomSchema>;

export const kickPlayerParamsSchema = joinRoomSchema.extend({
  seat: z.coerce.number().pipe(seatNumberSchema),
});

export type KickPlayerParams = z.infer<typeof kickPlayerParamsSchema>;

export type PlayerRoleReveal = {
  seat: z.infer<typeof seatNumberSchema>;
  role: Role;
};

export const joinedPlayerSchema = z.object({
  roomId: roomIdSchema,
  seat: seatNumberSchema,
  resumeToken: z.string().min(32),
});

export type JoinedPlayer = z.infer<typeof joinedPlayerSchema>;

export const roomConfirmationSchema = z.object({
  action: z.enum(["close", "rebuild"]),
});

export const rebuildRoomSchema = z.object({
  confirmationToken: z.string().min(32),
  roomId: roomIdSchema,
  config: gameConfigSchema,
});
