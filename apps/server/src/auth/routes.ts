import argon2 from "argon2";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";

import { adminLoginSchema } from "@lrs/protocol";

import type { AdminSessionStore } from "./session-store.js";

export const ADMIN_SESSION_COOKIE = "lrs_admin_session";

type AuthRouteOptions = {
  passwordHash: string;
  sessions: AdminSessionStore;
  onLogout: (token: string) => void;
};

function readSessionToken(request: FastifyRequest): string | undefined {
  const signedValue = request.cookies[ADMIN_SESSION_COOKIE];
  if (signedValue === undefined) return undefined;
  const result = request.unsignCookie(signedValue);
  return result.valid ? result.value : undefined;
}

export function isJudgeRequest(request: FastifyRequest, sessions: AdminSessionStore): boolean {
  return sessions.has(readSessionToken(request));
}

export function requireJudge(sessions: AdminSessionStore) {
  return async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    if (!isJudgeRequest(request, sessions)) {
      await reply.status(401).send({
        ok: false,
        error: { code: "UNAUTHORIZED", message: "请先登录管理员账号" },
      });
    }
  };
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  options: AuthRouteOptions,
): Promise<void> {
  app.post(
    "/api/v1/auth/login",
    { config: { rateLimit: { max: 5, timeWindow: "1 minute" } } },
    async (request, reply) => {
      const input = adminLoginSchema.parse(request.body);
      const validPassword = await argon2.verify(options.passwordHash, input.password);

      if (input.username !== "admin" || !validPassword) {
        return reply.status(401).send({
          ok: false,
          error: { code: "INVALID_CREDENTIALS", message: "用户名或密码错误" },
        });
      }

      const token = options.sessions.create();
      reply.setCookie(ADMIN_SESSION_COOKIE, token, {
        httpOnly: true,
        sameSite: "strict",
        path: "/",
        signed: true,
      });
      return { ok: true, data: { kind: "judge" as const } };
    },
  );

  app.post("/api/v1/auth/logout", async (request, reply) => {
    const token = readSessionToken(request);
    options.sessions.revoke(token);
    if (token !== undefined) options.onLogout(token);
    reply.clearCookie(ADMIN_SESSION_COOKIE, { path: "/" });
    return { ok: true, data: { kind: "anonymous" as const } };
  });
}
