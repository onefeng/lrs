import { expect, test } from "@playwright/test";

import { closePlayers, createRoom, joinPlayers, loginJudge } from "../helpers/clients";

test.describe("judge and isolated player clients", () => {
  test("creates a six-player room with independent browser sessions", async ({ browser, page }) => {
    await loginJudge(page);
    await createRoom(page, "42", 6);
    const players = await joinPlayers(browser, "42", 6);

    try {
      await expect(page.getByRole("heading", { name: "6 / 6" })).toBeVisible();
      for (const player of players) {
        await expect(player.page.getByText("等待开始")).toBeVisible();
        await expect(
          player.page.getByRole("heading", { name: `${player.seat} 号玩家` }),
        ).toBeVisible();
      }

      await players[0]?.page.reload();
      await expect(players[0]!.page.getByRole("heading", { name: "1 号玩家" })).toBeVisible();
      await expect(players[1]!.page.getByRole("heading", { name: "2 号玩家" })).toBeVisible();
    } finally {
      await closePlayers(players);
    }
  });
});
