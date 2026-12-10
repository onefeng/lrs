import { expect, test } from "@playwright/test";

import { closePlayers, createRoom, joinPlayers, loginJudge } from "../helpers/clients";

test.describe("judge and isolated player clients", () => {
  test("supports a player tab that shares the judge browser session", async ({ browser, page }) => {
    await loginJudge(page);
    await createRoom(page, "42", "standard_6");
    const sharedSessionPlayer = await page.context().newPage();
    await sharedSessionPlayer.goto("/join");
    await sharedSessionPlayer.getByLabel("两位数房间号").fill("42");
    await sharedSessionPlayer.getByRole("button", { name: "加入房间" }).click();
    await expect(sharedSessionPlayer.getByRole("heading", { name: "1 号玩家" })).toBeVisible();
    await sharedSessionPlayer.getByLabel("玩家备注").fill("小明");
    await sharedSessionPlayer.getByRole("button", { name: "保存备注" }).click();
    await expect(
      sharedSessionPlayer.getByRole("heading", { name: "1 号玩家 · 小明" }),
    ).toBeVisible();

    const players = await joinPlayers(browser, "42", 5, 2);

    try {
      await expect(page.getByRole("heading", { name: "6 / 6" })).toBeVisible();
      await expect(page.locator(".seat-card").filter({ hasText: "1 号" })).toContainText("小明");
      await expect(players[0]!.page.locator(".public-board")).toContainText("1号 · 小明");
      for (const player of players) {
        await expect(player.page.getByText("等待开始")).toBeVisible();
        await expect(
          player.page.getByRole("heading", { name: `${player.seat} 号玩家` }),
        ).toBeVisible();
      }

      await players[0]?.page.reload();
      await expect(players[0]!.page.getByRole("heading", { name: "2 号玩家" })).toBeVisible();
      await expect(players[1]!.page.getByRole("heading", { name: "3 号玩家" })).toBeVisible();

      page.once("dialog", (dialog) => dialog.accept());
      await page
        .locator(".seat-card")
        .filter({ hasText: "2 号" })
        .getByRole("button", { name: "移出玩家" })
        .click();
      await expect(page.getByRole("heading", { name: "5 / 6" })).toBeVisible();
      await expect(players[0]!.page.getByRole("heading", { name: "加入房间" })).toBeVisible();
      await expect(players[0]!.page.getByText("你已被管理员移出房间")).toBeVisible();
    } finally {
      await sharedSessionPlayer.close();
      await closePlayers(players);
    }
  });
});
