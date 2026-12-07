import { afterEach, describe, expect, it } from "vitest";

import { buildApp } from "../src/app.js";
import type { AppConfig } from "../src/config/env.js";

const config: AppConfig = {
  host: "127.0.0.1",
  port: 3000,
  logLevel: "silent",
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
});
