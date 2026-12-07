import { z } from "zod";

import { roomIdSchema } from "./game.js";

export const clientCommandSchema = z.object({
  commandId: z.string().uuid(),
  roomId: roomIdSchema,
  phaseInstanceId: z.string().uuid().optional(),
  expectedVersion: z.number().int().nonnegative(),
  payload: z.unknown(),
});

export type ClientCommand = z.infer<typeof clientCommandSchema>;

export const audioTaskSchema = z.object({
  taskId: z.string().uuid(),
  phaseInstanceId: z.string().uuid(),
  sequence: z.number().int().nonnegative(),
  clips: z.array(
    z.object({
      file: z.string().regex(/^[a-z0-9_]+\.m4a$/),
      pauseAfterMs: z.number().int().nonnegative().optional(),
    }),
  ),
  purpose: z.enum(["phase_open", "phase_close", "announcement", "countdown"]),
  blocking: z.boolean(),
});

export type AudioTask = z.infer<typeof audioTaskSchema>;
