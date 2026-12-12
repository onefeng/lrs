import { expect, type Browser, type BrowserContext, type Page } from "@playwright/test";

export type PlayerClient = {
  context: BrowserContext;
  page: Page;
  seat: number;
};

export async function loginJudge(page: Page): Promise<void> {
  await page.goto("/judge/login");
  await page.getByLabel("密码").fill("123456");
  await page.getByRole("button", { name: "登录" }).click();
  await expect(page.getByRole("heading", { name: "房间控制台" })).toBeVisible();
}

export async function createRoom(
  page: Page,
  roomId: string,
  gameModeId: "standard_6" | "wild_child_6" | "standard_7",
): Promise<void> {
  await page.getByLabel("房间号").fill(roomId);
  await page.getByLabel("游戏模式").selectOption(gameModeId);
  await page.getByRole("button", { name: "创建房间" }).click();
  await expect(page.getByText(`房间 ${roomId}`)).toBeVisible();
}

export async function joinPlayers(
  browser: Browser,
  roomId: string,
  count: number,
  firstSeat = 1,
): Promise<PlayerClient[]> {
  const players: PlayerClient[] = [];
  for (let seat = firstSeat; seat < firstSeat + count; seat += 1) {
    const context = await browser.newContext();
    const page = await context.newPage();
    await page.goto("/join");
    await page.getByLabel("两位数房间号").fill(roomId);
    await page.getByRole("button", { name: "加入房间" }).click();
    await expect(page.getByRole("heading", { name: `${seat} 号玩家` })).toBeVisible();
    players.push({ context, page, seat });
  }
  return players;
}

export async function closePlayers(players: PlayerClient[]): Promise<void> {
  await Promise.all(players.map(async ({ context }) => context.close()));
}
