import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";

import { audioAssetManifest } from "../audio/manifest.js";

export type RuntimeAssets = {
  indexHtml: string;
  assetsDir: string;
  audioDir: string;
};

export async function validateRuntimeAssets(
  staticDir: string,
  requireAudioAssets: boolean,
): Promise<RuntimeAssets> {
  const indexPath = join(staticDir, "index.html");
  const indexHtml = await readFile(indexPath, "utf8").catch(() => {
    throw new Error("Static web index is missing");
  });
  const assetsDir = join(staticDir, "assets");
  await requireDirectory(assetsDir, "Static asset directory is missing");
  const audioDir = join(staticDir, "audio");
  await requireDirectory(audioDir, "Audio asset directory is missing");

  if (requireAudioAssets) {
    for (const file of audioAssetManifest) {
      const fileStat = await stat(join(audioDir, file)).catch(() => null);
      if (fileStat === null || !fileStat.isFile() || fileStat.size === 0) {
        throw new Error(`Required audio asset is missing or empty: ${file}`);
      }
    }
  }
  return { indexHtml, assetsDir, audioDir };
}

async function requireDirectory(path: string, message: string): Promise<void> {
  const value = await stat(path).catch(() => null);
  if (value === null || !value.isDirectory()) throw new Error(message);
}
