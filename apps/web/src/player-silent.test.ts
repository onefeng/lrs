import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

const playerSources = [
  new URL("./views/PlayerView.vue", import.meta.url),
  new URL("./stores/player.ts", import.meta.url),
  new URL("./components/IdentityCard.vue", import.meta.url),
  new URL("./components/CountdownTimer.vue", import.meta.url),
];

describe("player views delegate playback to the authorized queue", () => {
  it("does not create browser audio objects or reference game audio assets", async () => {
    const source = (await Promise.all(playerSources.map((file) => readFile(file, "utf8")))).join(
      "\n",
    );
    expect(source).not.toMatch(/new\s+Audio\s*\(/);
    expect(source).not.toMatch(/AudioContext|webkitAudioContext/);
    expect(source).not.toMatch(/\.m4a|\/audio\//);
  });
});
