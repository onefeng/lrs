import { z } from "zod";

import { apiErrorSchema } from "./errors.js";

export function successResponseSchema<T extends z.ZodType>(data: T) {
  return z.object({ ok: z.literal(true), data });
}

export const errorResponseSchema = z.object({
  ok: z.literal(false),
  error: apiErrorSchema,
});
