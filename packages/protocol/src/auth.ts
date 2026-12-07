import { z } from "zod";

export const adminLoginSchema = z.object({
  username: z.string().min(1).max(64),
  password: z.string().min(1).max(256),
});

export type AdminLoginInput = z.infer<typeof adminLoginSchema>;

export const sessionViewSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("anonymous") }),
  z.object({ kind: z.literal("judge") }),
  z.object({
    kind: z.literal("player"),
    roomId: z.string(),
    seat: z.number().int().min(1).max(7),
  }),
]);

export type SessionView = z.infer<typeof sessionViewSchema>;
