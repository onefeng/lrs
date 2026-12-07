import { randomBytes } from "node:crypto";
import { resolve } from "node:path";

import { z } from "zod";

const DEFAULT_ADMIN_PASSWORD_HASH =
  "$argon2id$v=19$m=65536,t=3,p=4$2pfsibqbIjESMcVzG8gbIw$wP7GZLiMNq3nCwtp9/7jrpQkNrmNxWrXJPG7/LAglOk";

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  HOST: z.string().min(1).default("0.0.0.0"),
  PORT: z.coerce.number().int().min(1).max(65_535).default(3000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
  ADMIN_PASSWORD_HASH: z.string().startsWith("$argon2id$").optional(),
  SESSION_SECRET: z.string().min(32).optional(),
  STATIC_DIR: z.string().min(1).optional(),
  REQUIRE_AUDIO_ASSETS: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .optional(),
});

export type AppConfig = {
  host: string;
  port: number;
  logLevel: z.infer<typeof envSchema>["LOG_LEVEL"];
  adminPasswordHash: string;
  sessionSecret: string;
  staticDir: string | null;
  requireAudioAssets: boolean;
};

export function loadConfig(environment: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = envSchema.parse(environment);
  if (parsed.NODE_ENV === "production" && parsed.SESSION_SECRET === undefined) {
    throw new Error("SESSION_SECRET is required in production");
  }
  if (parsed.NODE_ENV === "production" && parsed.ADMIN_PASSWORD_HASH === undefined) {
    throw new Error("ADMIN_PASSWORD_HASH is required in production");
  }

  return {
    host: parsed.HOST,
    port: parsed.PORT,
    logLevel: parsed.LOG_LEVEL,
    adminPasswordHash: parsed.ADMIN_PASSWORD_HASH ?? DEFAULT_ADMIN_PASSWORD_HASH,
    sessionSecret: parsed.SESSION_SECRET ?? randomBytes(32).toString("base64url"),
    staticDir:
      parsed.STATIC_DIR === undefined
        ? parsed.NODE_ENV === "production"
          ? resolve("apps/web/dist")
          : null
        : resolve(parsed.STATIC_DIR),
    requireAudioAssets: parsed.REQUIRE_AUDIO_ASSETS ?? parsed.NODE_ENV === "production",
  };
}
