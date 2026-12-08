import { expect, test } from "@playwright/test";

import { closePlayers, createRoom, joinPlayers, loginJudge } from "../helpers/clients";

test.describe("judge and isolated player clients", () => {
  test("supports a player tab that shares the judge browser session", async ({ browser, page }) => {
    await loginJudge(page);
    await createRoom(page, "42", 6);
    const sharedSessionPlayer = await page.context().newPage();
    await sharedSessionPlayer.goto("/join");
    await sharedSessionPlayer.getByLabel("两位数房间号").fill("42");
    await sharedSessionPlayer.getByRole("button", { name: "加入房间" }).click();
    await expect(sharedSessionPlayer.getByRole("heading", { name: "1 号玩家" })).toBeVisible();

    const players = await joinPlayers(browser, "42", 5, 2);

    try {
      await expect(page.getByRole("heading", { name: "6 / 6" })).toBeVisible();
      for (const player of players) {
        await expect(player.page.getByText("等待开始")).toBeVisible();
        await expect(
          player.page.getByRole("heading", { name: `${player.seat} 号玩家` }),
        ).toBeVisible();
      }

      await players[0]?.page.reload();
      await expect(players[0]!.page.getByRole("heading", { name: "2 号玩家" })).toBeVisible();
      await expect(players[1]!.page.getByRole("heading", { name: "3 号玩家" })).toBeVisible();
    } finally {
      await sharedSessionPlayer.close();
      await closePlayers(players);
    }
  });
});
