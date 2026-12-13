import { test, expect, type Page } from "@playwright/test";
import { io } from "socket.io-client";
import {
  closePlayers,
  createRoom,
  joinPlayers,
  loginJudge,
  type PlayerClient,
} from "../helpers/clients";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function choose(player: PlayerClient, target: number | string, confirm: string) {
  const card = player.page.locator(".action-card").filter({ has: button(player.page, confirm) });
  await card
    .getByRole("button", {
      name: typeof target === "number" ? target + " 号" : target,
      exact: true,
    })
    .click({ timeout: 15000 });
  await button(player.page, confirm).click();
}
async function finishDay(players: PlayerClient[]) {
  const order = players[0]!.page.locator(".speech-order li");
  await expect(order).toHaveCount(players.length, { timeout: 15000 });
  const seats = (await order.allTextContents()).map((text) => parseInt(text, 10));
  expect([...seats].sort()).toEqual(players.map((p) => p.seat).sort());
  for (const [index, seat] of seats.entries()) {
    const speaker = players.find((p) => p.seat === seat)!;
    await expect(speaker.page.locator(".speech-order li[aria-current=step]")).toContainText(
      seat + "号",
    );
    await expect(speaker.page.locator(".speech-order .done")).toHaveCount(index);
    await button(speaker.page, "结束发言").click();
  }
}
async function identify(players: PlayerClient[]) {
  return Promise.all(
    players.map(async (p) => {
      const card = p.page.locator(".identity-card");
      await card.locator("button").click();
      const role = await card.locator("strong").innerText();
      const color = await card.locator("strong").evaluate((el) => getComputedStyle(el).color);
      await button(p.page, "隐藏身份").click();
      await expect(card).not.toHaveAttribute("style", /--role-/);
      return { ...p, role, color };
    }),
  );
}
async function snapshot(page: Page) {
  return (await (await page.request.get("/api/v1/rooms/42/snapshot")).json()).data;
}
test.beforeEach(async ({ page }) => {
  await page.context().addInitScript(() => {
    // Keep queue ordering and ACKs real while controlling browser playback.
    HTMLMediaElement.prototype.play = async function () {
      if (this.src.endsWith("game_start.m4a") && sessionStorage.getItem("failOnce")) {
        sessionStorage.removeItem("failOnce");
        throw new DOMException("blocked", "NotAllowedError");
      }
      queueMicrotask(() => this.dispatchEvent(new Event("ended")));
    };
  });
  await loginJudge(page);
});
test("standard night, duplicate votes, exile, victory and rematch", async ({
  page,
  browser,
  baseURL,
}) => {
  await createRoom(page, "42", "standard_5");
  const clients = await joinPlayers(browser, "42", 5);
  try {
    await button(page, "开始游戏").click();
    const players = await identify(clients);
    const find = (role: string) => players.find((p) => p.role === role)!;
    const wolf = find("狼人");
    await choose(wolf, "空刀", "确认目标");
    await button(find("女巫").page, "不使用药物").click();
    await choose(find("预言家"), wolf.seat, "确认查验");
    await finishDay(players);
    await expect(button(wolf.page, "确认投票")).toBeVisible();
    const token = await wolf.page.evaluate(() => sessionStorage.getItem("lrs.player.resume-token"));
    const socket = io(baseURL!, { auth: { resumeToken: token }, transports: ["websocket"] });
    try {
      const state = await snapshot(page);
      const vote = {
        roomId: "42",
        commandId: crypto.randomUUID(),
        expectedVersion: state.version,
        phaseInstanceId: state.phaseInstanceId,
        payload: { type: "vote", target: wolf.seat },
      };
      const send = (data: typeof vote) => socket.timeout(3000).emitWithAck("player.action", data);
      const ack = await send(vote);
      expect(ack.ok).toBe(true);
      expect(await send(vote)).toEqual(ack);
      expect((await send({ ...vote, commandId: crypto.randomUUID() })).error.code).toBe(
        "ACTION_ALREADY_SUBMITTED",
      );
    } finally {
      socket.disconnect();
    }
    await Promise.all(
      players.filter((p) => p !== wolf).map((p) => choose(p, wolf.seat, "确认投票")),
    );
    await expect(page.locator(".winner-banner")).toHaveText("好人阵营获胜");
    expect(new Set(players.map((p) => p.color)).size).toBe(4);
    for (const player of players) {
      await expect(wolf.page.locator(".reveal-role").nth(player.seat - 1)).toHaveCSS(
        "color",
        player.color,
      );
    }
    await Promise.all(players.map((p) => button(p.page, "再来一局 / 已准备").click()));
    await button(page, "开始下一局").click();
    await expect(page.locator(".phase-card h2")).toHaveText("狼人行动");
    expect((await snapshot(page)).history).toEqual([]);
  } finally {
    await closePlayers(clients);
  }
});
test("wild child timeout selects a model, then wolves and child lose", async ({
  page,
  browser,
}) => {
  await createRoom(page, "42", "wild_child_6");
  const clients = await joinPlayers(browser, "42", 6);
  try {
    await button(page, "开始游戏").click();
    const players = await identify(clients);
    const child = players.find((p) => p.role === "野孩子")!;
    const wolves = players.filter((p) => p.role === "狼人");
    await expect(child.page.getByText("选择一名玩家作为榜样")).toBeVisible();
    await expect(child.page.getByRole("heading", { name: /榜样：/ })).toBeVisible({
      timeout: 36000,
    });
    await Promise.all(wolves.map((p) => choose(p, wolves[0]!.seat, "确认目标")));
    await choose(
      players.find((p) => p.role === "女巫")!,
      child.seat,
      "确认使用毒药",
    );
    await choose(
      players.find((p) => p.role === "预言家")!,
      wolves[1]!.seat,
      "确认查验",
    );
    await button(wolves[0]!.page, "结束发言").click({ timeout: 15000 });
    const alive = players.filter((p) => p !== child && p !== wolves[0]);
    await finishDay(alive);
    await Promise.all(alive.map((p) => choose(p, wolves[1]!.seat, "确认投票")));
    await expect(page.locator(".winner-banner")).toHaveText("好人阵营获胜");
  } finally {
    await closePlayers(clients);
  }
});
test("fox reversal, white wolf explosion and dawn revival lead to fox victory", async ({
  page,
  browser,
}) => {
  await createRoom(page, "42", "white_wolf_fox_reviver_7");
  const clients = await joinPlayers(browser, "42", 7);
  try {
    await button(page, "开始游戏").click();
    const players = await identify(clients);
    const find = (role: string) => players.find((p) => p.role === role)!;
    const wolf = find("狼人"),
      white = find("白狼王"),
      villager = find("村民");
    for (const p of [wolf, white]) await choose(p, "空刀", "确认目标");
    for (const night of [1, 2]) {
      if (night === 2) {
        await choose(white, villager.seat, "确认自爆");
        await choose(find("复生者"), villager.seat, "确认选择");
        await choose(wolf, wolf.seat, "确认目标");
      }
      await button(find("女巫").page, "不使用药物").click();
      await choose(find("狐狸"), wolf.seat, "确认选择");
      await choose(find("预言家"), wolf.seat, "确认查验");
    }
    await expect(page.locator(".winner-banner")).toHaveText("狐狸获胜", { timeout: 15000 });
    expect((await snapshot(page)).history).toContainEqual({
      type: "revival",
      night: 2,
      seat: villager.seat,
    });
    await expect(villager.page.locator(".end-card h2")).toHaveText("狐狸获胜");
  } finally {
    await closePlayers(clients);
  }
});
test("audio failure, duplicate start, leader handoff, reconnect, room reset and logout", async ({
  page,
  browser,
  baseURL,
}) => {
  await createRoom(page, "42", "standard_5");
  const clients = await joinPlayers(browser, "42", 5);
  const context = page.context();
  const cookie = (await context.cookies()).map((c) => c.name + "=" + c.value).join("; ");
  const socket = io(baseURL!, { transports: ["websocket"], extraHeaders: { cookie } });
  try {
    await page.evaluate(() => sessionStorage.setItem("failOnce", "yes"));
    const state = await snapshot(page);
    const start = {
      roomId: "42",
      commandId: crypto.randomUUID(),
      expectedVersion: state.version,
      payload: {},
    };
    socket.emit("judge.game_start", start);
    await expect(button(page, "继续")).toBeVisible();
    const paused = await snapshot(page);
    expect(paused.audioError).toBe("NotAllowedError");
    const result = await socket.timeout(3000).emitWithAck("judge.game_start", {
      ...start,
      commandId: crypto.randomUUID(),
      expectedVersion: paused.version,
    });
    expect(result.error.code).toBe("ROOM_ALREADY_STARTED");
    expect((await snapshot(page)).audioTaskPending).toBe(true);
    socket.disconnect();
    const second = await context.newPage();
    await second.goto("/judge/room");
    await expect(second.getByText("等待当前设备成为语音主连接")).toBeVisible();
    await page.close();
    await expect(second.getByText("语音播放已自动开启")).toBeVisible();
    await button(second, "继续").click();
    await expect(second.locator(".phase-card h2")).toHaveText("狼人行动");
    const third = await context.newPage();
    await third.goto("/judge/room");
    await expect(third.getByText("等待当前设备成为语音主连接")).toBeVisible();
    await expect(second.locator(".phase-card h2")).toHaveText("狼人行动");
    await third.close();
    await second.reload();
    await expect(button(second, "继续")).toBeVisible();
    await button(second, "继续").click();
    await expect(second.locator(".phase-card h2")).toHaveText("狼人行动");
    const client = clients[0]!;
    await client.context.setOffline(true);
    await client.page.reload().catch(() => undefined);
    await expect(second.locator(".seat-card").first()).toContainText("离线");
    await client.context.setOffline(false);
    await client.page.goto("/play");
    await expect(client.page.getByRole("heading", { name: "1 号玩家" })).toBeVisible();
    await expect(client.page.locator(".phase-summary h2")).toHaveText("狼人行动");
    second.on("dialog", (dialog) => dialog.accept());
    await button(second, "重建房间").click();
    for (const p of clients) await expect(p.page).toHaveURL(/\/join$/);
    await client.page.getByLabel("两位数房间号").fill("42");
    await button(client.page, "加入房间").click();
    await expect(client.page).toHaveURL(/\/play$/);
    await button(second, "关闭房间").click();
    await expect(client.page).toHaveURL(/\/join$/);
    const other = await context.newPage();
    await other.goto("/judge/room");
    await expect(other.getByText("实时连接正常")).toBeVisible();
    socket.connect();
    await expect.poll(() => socket.connected).toBe(true);
    await button(second, "退出登录").click();
    await expect.poll(() => socket.connected).toBe(false);
    await expect(other).toHaveURL(/\/judge\/login$/);
    expect(
      (
        await other.request.get("/api/v1/rooms/42/players/1/role", { headers: { cookie } })
      ).status(),
    ).toBe(401);
  } finally {
    socket.disconnect();
    await closePlayers(clients);
  }
});

test("automatic host starts without a judge and transfers playback to one player at a time", async ({
  page,
  browser,
}) => {
  await createRoom(page, "42", "standard_5", "auto");
  const clients = await joinPlayers(browser, "42", 5);
  const first = clients[0]!.page,
    backup = clients[1]!.page,
    observer = clients[2]!.page;
  try {
    for (const { page: client } of clients) {
      await client.evaluate(() => {
        HTMLMediaElement.prototype.play = async function () {
          if (!this.src.endsWith("audio_test.m4a")) sessionStorage.setItem("played", "yes");
          queueMicrotask(() => this.dispatchEvent(new Event("ended")));
        };
      });
    }
    await Promise.all(clients.map((p) => button(p.page, "我已准备").click()));
    await expect(observer.getByText("游戏即将开始")).toHaveCount(0);
    await expect(button(observer, "启用语音")).toHaveCount(0);
    await button(first, "启用语音").click();
    await button(backup, "启用语音").click();
    await expect(observer.getByText("游戏即将开始")).toBeVisible();
    await button(observer, "取消准备").click();
    await expect(observer.getByText("游戏即将开始")).toHaveCount(0);
    const request = page.context().request;
    await page.close();
    await button(observer, "我已准备").click();
    await expect(observer.locator(".phase-summary h2")).toHaveText("狼人行动", { timeout: 10000 });
    expect((await request.get("/api/v1/rooms/42/players/1/role")).status()).toBe(403);
    expect(await first.evaluate(() => sessionStorage.getItem("played"))).toBe("yes");
    expect(await backup.evaluate(() => sessionStorage.getItem("played"))).toBeNull();
    await first.close();
    await expect(backup.getByText("本机正在主持")).toBeVisible();
    await backup.close();
    await expect(observer.locator(".phase-summary h2")).toHaveText("游戏已暂停");
    await button(observer, "接管语音").click();
    await expect(observer.locator(".phase-summary h2")).toHaveText("狼人行动");
  } finally {
    await closePlayers(clients);
  }
});
