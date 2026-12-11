import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";

import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config/env.js";

const config: AppConfig = {
  host: "127.0.0.1",
  port: 3000,
  logLevel: "silent",
  adminPasswordHash:
    "$argon2id$v=19$m=65536,t=3,p=4$2pfsibqbIjESMcVzG8gbIw$wP7GZLiMNq3nCwtp9/7jrpQkNrmNxWrXJPG7/LAglOk",
  sessionSecret: "test-session-secret-with-at-least-32-characters",
  staticDir: null,
  requireAudioAssets: false,
};

const apps: Awaited<ReturnType<typeof buildApp>>[] = [];

afterEach(async () => {
  await Promise.all(apps.splice(0).map(async (app) => app.close()));
});

describe("server application", () => {
  it("reports liveness", async () => {
    const app = await buildApp(config);
    apps.push(app);

    const response = await app.inject({ method: "GET", url: "/api/v1/health/live" });

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ ok: true, data: { status: "alive" } });
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["x-frame-options"]).toBe("DENY");
    expect(response.headers["content-security-policy"]).toContain("default-src 'self'");
  });

  it("serves web assets and falls back to the SPA for browser routes", async () => {
    const root = await mkdtemp(join(tmpdir(), "lrs-static-"));
    await mkdir(join(root, "assets"));
    await mkdir(join(root, "audio"));
    await writeFile(join(root, "index.html"), "<!doctype html><title>LRS</title>");
    await writeFile(join(root, "assets", "app.js"), "console.log('ready')");
    await writeFile(join(root, "audio", "audio_test.m4a"), "fixture");

    try {
      const app = await buildApp({ ...config, staticDir: root });
      apps.push(app);

      const route = await app.inject({
        method: "GET",
        url: "/judge/room",
        headers: { accept: "text/html" },
      });
      expect(route.statusCode).toBe(200);
      expect(route.body).toContain("<title>LRS</title>");

      const asset = await app.inject({ method: "GET", url: "/assets/app.js" });
      expect(asset.statusCode).toBe(200);
      expect(asset.body).toContain("ready");

      const audio = await app.inject({ method: "GET", url: "/audio/audio_test.m4a" });
      expect(audio.statusCode).toBe(200);
      expect(audio.headers["content-type"]).toContain("audio/mp4");

      const api = await app.inject({
        method: "GET",
        url: "/api/unknown",
        headers: { accept: "text/html" },
      });
      expect(api.statusCode).toBe(404);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("returns the standard not-found response", async () => {
    const app = await buildApp(config);
    apps.push(app);

    const response = await app.inject({ method: "GET", url: "/missing" });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      ok: false,
      error: { code: "ROUTE_NOT_FOUND", message: "请求的资源不存在" },
    });
  });

  it("authenticates the judge and creates a room", async () => {
    const app = await buildApp(config);
    apps.push(app);

    const unauthorized = await app.inject({
      method: "POST",
      url: "/api/v1/rooms",
      payload: { roomId: "42", config: { gameModeId: "standard_6" } },
    });
    expect(unauthorized.statusCode).toBe(401);

    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "admin", password: "123456" },
    });
    expect(login.statusCode).toBe(200);
    const cookie = login.cookies.find((item) => item.name === "lrs_admin_session");
    expect(cookie?.httpOnly).toBe(true);

    const created = await app.inject({
      method: "POST",
      url: "/api/v1/rooms",
      cookies: { lrs_admin_session: cookie?.value ?? "" },
      payload: { roomId: "42", config: { gameModeId: "standard_6" } },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({
      ok: true,
      data: { roomId: "42", capacity: 6, status: "waiting", version: 0 },
    });
  });

  it("assigns unique seats and returns independent resume tokens", async () => {
    const app = await buildApp(config);
    apps.push(app);
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "admin", password: "123456" },
    });
    const cookie = login.cookies.find((item) => item.name === "lrs_admin_session");
    await app.inject({
      method: "POST",
      url: "/api/v1/rooms",
      cookies: { lrs_admin_session: cookie?.value ?? "" },
      payload: { roomId: "42", config: { gameModeId: "standard_6" } },
    });

    const first = await app.inject({ method: "POST", url: "/api/v1/rooms/42/join" });
    const second = await app.inject({ method: "POST", url: "/api/v1/rooms/42/join" });

    expect(first.statusCode).toBe(201);
    expect(second.statusCode).toBe(201);
    expect(first.json().data).toMatchObject({ roomId: "42", seat: 1 });
    expect(second.json().data).toMatchObject({ roomId: "42", seat: 2 });
    expect(first.json().data.resumeToken).not.toBe(second.json().data.resumeToken);

    const restored = await app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { authorization: `Bearer ${first.json().data.resumeToken}` },
    });
    expect(restored.json()).toEqual({
      ok: true,
      data: { kind: "player", roomId: "42", seat: 1 },
    });
  });

  it("requires confirmation before closing and invalidates old player tokens", async () => {
    const app = await buildApp(config);
    apps.push(app);
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "admin", password: "123456" },
    });
    const cookie = login.cookies.find((item) => item.name === "lrs_admin_session")?.value ?? "";
    const adminCookies = { lrs_admin_session: cookie };
    await app.inject({
      method: "POST",
      url: "/api/v1/rooms",
      cookies: adminCookies,
      payload: { roomId: "42", config: { gameModeId: "standard_6" } },
    });
    const joined = await app.inject({ method: "POST", url: "/api/v1/rooms/42/join" });
    const resumeToken = joined.json().data.resumeToken as string;

    const unconfirmed = await app.inject({
      method: "DELETE",
      url: "/api/v1/rooms/42",
      cookies: adminCookies,
    });
    expect(unconfirmed.statusCode).toBe(409);

    const confirmation = await app.inject({
      method: "POST",
      url: "/api/v1/rooms/42/confirmation",
      cookies: adminCookies,
      payload: { action: "close" },
    });
    const confirmationToken = confirmation.json().data.token as string;
    const closed = await app.inject({
      method: "DELETE",
      url: "/api/v1/rooms/42",
      cookies: adminCookies,
      headers: { "x-confirmation-token": confirmationToken },
    });
    expect(closed.statusCode).toBe(200);
    expect(closed.json().data).toMatchObject({ status: "closed", occupied: 0 });

    const restored = await app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { authorization: `Bearer ${resumeToken}` },
    });
    expect(restored.json()).toEqual({ ok: true, data: { kind: "anonymous" } });
  });

  it("allows the judge to kick a player and invalidates the resume token", async () => {
    const app = await buildApp(config);
    apps.push(app);
    const login = await app.inject({
      method: "POST",
      url: "/api/v1/auth/login",
      payload: { username: "admin", password: "123456" },
    });
    const adminCookies = {
      lrs_admin_session:
        login.cookies.find((item) => item.name === "lrs_admin_session")?.value ?? "",
    };
    await app.inject({
      method: "POST",
      url: "/api/v1/rooms",
      cookies: adminCookies,
      payload: { roomId: "42", config: { gameModeId: "standard_6" } },
    });
    const joined = await app.inject({ method: "POST", url: "/api/v1/rooms/42/join" });
    const resumeToken = joined.json().data.resumeToken as string;

    const unauthorizedRole = await app.inject({
      method: "GET",
      url: "/api/v1/rooms/42/players/1/role",
    });
    expect(unauthorizedRole.statusCode).toBe(401);

    const unassignedRole = await app.inject({
      method: "GET",
      url: "/api/v1/rooms/42/players/1/role",
      cookies: adminCookies,
    });
    expect(unassignedRole.statusCode).toBe(409);
    expect(unassignedRole.json()).toMatchObject({
      ok: false,
      error: { code: "GAME_NOT_STARTED" },
    });

    const unauthorized = await app.inject({
      method: "DELETE",
      url: "/api/v1/rooms/42/players/1",
    });
    expect(unauthorized.statusCode).toBe(401);

    const kicked = await app.inject({
      method: "DELETE",
      url: "/api/v1/rooms/42/players/1",
      cookies: adminCookies,
    });
    expect(kicked.statusCode).toBe(200);
    expect(kicked.json().data).toMatchObject({ occupied: 0, version: 2 });

    const restored = await app.inject({
      method: "GET",
      url: "/api/v1/session",
      headers: { authorization: `Bearer ${resumeToken}` },
    });
    expect(restored.json()).toEqual({ ok: true, data: { kind: "anonymous" } });

    const replacement = await app.inject({ method: "POST", url: "/api/v1/rooms/42/join" });
    expect(replacement.json().data).toMatchObject({ seat: 1 });
  });
});
