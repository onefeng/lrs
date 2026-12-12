import { resolve } from "node:path";

import { defineConfig, devices } from "@playwright/test";

const repositoryRoot = resolve(import.meta.dirname, "../..");

export default defineConfig({
  testDir: "./specs",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  retries: process.env.CI === undefined ? 0 : 1,
  reporter: process.env.CI === undefined ? "line" : "github",
  use: {
    baseURL: "http://localhost:3100",
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command:
      "NODE_ENV=production HOST=127.0.0.1 PORT=3100 LOG_LEVEL=warn REQUIRE_AUDIO_ASSETS=false " +
      `STATIC_DIR=${resolve(repositoryRoot, "apps/web/dist")} ` +
      "SESSION_SECRET=e2e-session-secret-with-at-least-32-characters " +
      "ADMIN_PASSWORD_HASH='$argon2id$v=19$m=65536,t=3,p=4$2pfsibqbIjESMcVzG8gbIw$wP7GZLiMNq3nCwtp9/7jrpQkNrmNxWrXJPG7/LAglOk' " +
      "node apps/server/dist/main.js",
    cwd: repositoryRoot,
    url: "http://localhost:3100/api/v1/health/live",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
