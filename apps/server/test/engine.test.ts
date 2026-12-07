import { describe, expect, it, vi } from "vitest";

import { SerialCommandQueue } from "../src/game/engine/command-queue.js";
import {
  DeadlineScheduler,
  remainingTime,
  resumedDeadline,
} from "../src/game/engine/deadline-scheduler.js";
import {
  assertCurrentCommand,
  CommandGuardError,
  CommandResultCache,
} from "../src/game/engine/idempotency.js";

describe("serial command queue", () => {
  it("executes commands in arrival order and continues after failures", async () => {
    const queue = new SerialCommandQueue();
    const order: number[] = [];
    let releaseFirst: (() => void) | undefined;
    const first = queue.enqueue(
      async () =>
        new Promise<void>((resolve) => {
          releaseFirst = () => {
            order.push(1);
            resolve();
          };
        }),
    );
    const second = queue.enqueue(() => {
      order.push(2);
      throw new Error("expected failure");
    });
    const third = queue.enqueue(() => order.push(3));

    expect(order).toEqual([]);
    await Promise.resolve();
    releaseFirst?.();
    await first;
    await expect(second).rejects.toThrow("expected failure");
    await third;
    expect(order).toEqual([1, 2, 3]);
  });
});

describe("command guards", () => {
  it("returns the original result for a duplicate command", () => {
    const cache = new CommandResultCache();
    expect(cache.record("command-1", { accepted: true })).toEqual({ accepted: true });
    expect(cache.record("command-1", { accepted: false })).toEqual({ accepted: true });
  });

  it("rejects stale versions and old phase instances", () => {
    expect(() =>
      assertCurrentCommand({
        currentPhaseInstanceId: "new",
        commandPhaseInstanceId: "old",
        currentVersion: 4,
        expectedVersion: 4,
      }),
    ).toThrow(new CommandGuardError("INVALID_PHASE"));
    expect(() =>
      assertCurrentCommand({
        currentPhaseInstanceId: "phase",
        commandPhaseInstanceId: "phase",
        currentVersion: 4,
        expectedVersion: 3,
      }),
    ).toThrow(new CommandGuardError("STALE_STATE"));
  });
});

describe("deadline scheduler", () => {
  it("uses an absolute deadline and supports cancellation", () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000);
    const callback = vi.fn();
    const scheduler = new DeadlineScheduler();
    scheduler.schedule(1_500, callback);
    vi.advanceTimersByTime(499);
    expect(callback).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(callback).toHaveBeenCalledOnce();

    scheduler.schedule(2_000, callback);
    scheduler.cancel();
    vi.advanceTimersByTime(1_000);
    expect(callback).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });

  it("freezes and restores remaining time", () => {
    expect(remainingTime(5_000, 3_250)).toBe(1_750);
    expect(remainingTime(3_000, 3_250)).toBe(0);
    expect(resumedDeadline(1_750, 8_000)).toBe(9_750);
  });
});
