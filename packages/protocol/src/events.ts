import { z } from "zod";

import { roomIdSchema, seatNumberSchema } from "./game.js";

export const playerRemarkSchema = z
  .string()
  .trim()
  .max(16)
  .regex(/^[^\p{C}\r\n]*$/u);

export const clientCommandSchema = z.object({
  commandId: z.string().uuid(),
  roomId: roomIdSchema,
  phaseInstanceId: z.string().uuid().optional(),
  expectedVersion: z.number().int().nonnegative(),
  payload: z.unknown(),
});

export type ClientCommand = z.infer<typeof clientCommandSchema>;

export const playerActionPayloadSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("remark"), remark: playerRemarkSchema }),
  z.object({ type: z.literal("wild_child"), target: seatNumberSchema }),
  z.object({ type: z.literal("fox"), target: seatNumberSchema.nullable() }),
  z.object({ type: z.literal("reviver"), target: seatNumberSchema.nullable() }),
  z.object({ type: z.literal("white_wolf"), target: seatNumberSchema }),
  z.object({ type: z.literal("wolf"), target: seatNumberSchema.nullable() }),
  z.object({
    type: z.literal("witch"),
    action: z.discriminatedUnion("type", [
      z.object({ type: z.literal("none") }),
      z.object({ type: z.literal("antidote") }),
      z.object({ type: z.literal("poison"), target: seatNumberSchema }),
    ]),
  }),
  z.object({ type: z.literal("seer"), target: seatNumberSchema }),
  z.object({ type: z.literal("finish_speech") }),
  z.object({ type: z.literal("vote"), target: seatNumberSchema.nullable() }),
  z.object({ type: z.literal("hunter"), target: seatNumberSchema.nullable() }),
  z.object({ type: z.literal("ready"), ready: z.boolean() }),
  z.object({ type: z.literal("leave") }),
]);

export type PlayerActionPayload = z.infer<typeof playerActionPayloadSchema>;

export const audioTaskAckPayloadSchema = z.object({ taskId: z.string().uuid() });
export const audioTaskFailurePayloadSchema = audioTaskAckPayloadSchema.extend({
  errorCode: z.string().min(1).max(80),
});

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
