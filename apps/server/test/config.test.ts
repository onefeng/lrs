import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, describe, expect, it } from "vitest";

import { loadConfig } from "../src/config/env.js";
import { validateRuntimeAssets } from "../src/config/runtime-assets.js";

const temporaryDirectories: string[] = [];

afterEach(async () => {
  await Promise.all(
    temporaryDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe("runtime configuration", () => {
  it("requires explicit production secrets", () => {
    expect(() => loadConfig({ NODE_ENV: "production" })).toThrow(
      "SESSION_SECRET is required in production",
    );
    expect(() =>
      loadConfig({
        NODE_ENV: "production",
        SESSION_SECRET: "production-session-secret-with-at-least-32-characters",
      }),
    ).toThrow("ADMIN_PASSWORD_HASH is required in production");
  });

  it("enables production static and audio validation defaults", () => {
    const config = loadConfig({
      NODE_ENV: "production",
      SESSION_SECRET: "production-session-secret-with-at-least-32-characters",
      ADMIN_PASSWORD_HASH:
        "$argon2id$v=19$m=65536,t=3,p=4$2pfsibqbIjESMcVzG8gbIw$wP7GZLiMNq3nCwtp9/7jrpQkNrmNxWrXJPG7/LAglOk",
    });
    expect(config.staticDir).toBe(resolve("apps/web/dist"));
    expect(config.requireAudioAssets).toBe(true);
  });

  it("validates the web distribution and optional audio manifest", async () => {
    const root = await mkdtemp(join(tmpdir(), "lrs-assets-"));
    temporaryDirectories.push(root);
    await mkdir(join(root, "assets"));
    await mkdir(join(root, "audio"));
    await writeFile(join(root, "index.html"), "<main>ready</main>");

    await expect(validateRuntimeAssets(root, false)).resolves.toMatchObject({
      indexHtml: "<main>ready</main>",
    });
    await expect(validateRuntimeAssets(root, true)).rejects.toThrow(
      "Required audio asset is missing or empty: audio_test.m4a",
    );
  });
});
