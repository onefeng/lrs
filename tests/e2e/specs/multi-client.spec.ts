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

    await sharedSessionPlayer.reload();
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

      await players[0]!.page.getByLabel("两位数房间号").fill("42");
      await players[0]!.page.getByRole("button", { name: "加入房间" }).click();
      await expect(page.getByRole("heading", { name: "6 / 6" })).toBeVisible();
      await page.getByRole("button", { name: "开始游戏" }).click();

      const firstSeat = page.locator(".seat-card").filter({ hasText: "1 号" });
      await firstSeat.getByRole("button", { name: "查看身份" }).click();
      await expect(firstSeat.locator(".role-chip")).toContainText("身份：");
      await firstSeat.getByRole("button", { name: "隐藏身份" }).click();
      await expect(firstSeat.locator(".role-chip")).toHaveCount(0);
    } finally {
      await sharedSessionPlayer.close();
      await closePlayers(players);
    }
  });
});

test("restores a closed tab, cancels readiness and lets a waiting browser claim an expired seat", async ({
  page,
  browser,
}) => {
  await loginJudge(page);
  await createRoom(page, "42", "standard_5", "auto");
  const players = await joinPlayers(browser, "42", 5);
  const guest = await browser.newContext();
  try {
    const first = players[0]!;
    await first.page.getByRole("button", { name: "我已准备" }).click();
    await expect(first.page.getByRole("button", { name: "取消准备" })).toBeVisible();
    await first.page.close();
    const seat = page.locator(".seat-card").first();
    await expect(seat).toContainText("离线");
    const back = await first.context.newPage();
    await back.goto("/join");
    await expect(back.getByRole("heading", { name: "1 号玩家" })).toBeVisible();
    await expect(back.getByRole("button", { name: "我已准备" })).toBeVisible();
    back.once("dialog", (dialog) => dialog.accept());
    await back.getByRole("button", { name: "退出房间并释放座位" }).click();
    await expect(back).toHaveURL(/\/join$/);
    await expect(seat).toContainText("等待加入");
    await back.getByLabel("两位数房间号").fill("42");
    await back.getByRole("button", { name: "加入房间" }).click();
    await expect(back).toHaveURL(/\/play$/);
    await back.close();
    await expect(seat).toContainText("离线");
    const waiting = await guest.newPage();
    await waiting.goto("/join");
    await waiting.getByLabel("两位数房间号").fill("42");
    await waiting.getByRole("button", { name: "加入房间" }).click();
    await waiting.getByRole("button", { name: "自动等待加入" }).click();
    await expect(waiting.getByRole("heading", { name: "1 号玩家" })).toBeVisible({
      timeout: 38000,
    });
    await expect(waiting.getByRole("button", { name: "启用语音" })).toBeVisible();
  } finally {
    await guest.close();
    await closePlayers(players);
  }
});
