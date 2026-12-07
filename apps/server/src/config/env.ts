import { randomBytes } from "node:crypto";

import { z } from "zod";

const DEFAULT_ADMIN_PASSWORD_HASH =
  "$argon2id$v=19$m=65536,t=3,p=4$2pfsibqbIjESMcVzG8gbIw$wP7GZLiMNq3nCwtp9/7jrpQkNrmNxWrXJPG7/LAglOk";

const envSchema = z.object({
  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  ADMIN_PASSWORD_HASH: z.string().startsWith("$argon2id$").default(DEFAULT_ADMIN_PASSWORD_HASH),
  SESSION_SECRET: z.string().min(32).optional(),
});

export type AppConfig = {
  host: string;
  port: number;
  logLevel: z.infer<typeof envSchema>["LOG_LEVEL"];
  adminPasswordHash: string;
  sessionSecret: string;
};

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(environment);

  return {
    host: parsed.HOST,
    port: parsed.PORT,
    logLevel: parsed.LOG_LEVEL,
    adminPasswordHash: parsed.ADMIN_PASSWORD_HASH,
    sessionSecret: parsed.SESSION_SECRET ?? randomBytes(32).toString("base64url"),
  };
}
