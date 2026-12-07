export type SchedulerClock = {
  now: () => number;
  setTimer: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  clearTimer: (timer: ReturnType<typeof setTimeout>) => void;
};

const systemClock: SchedulerClock = {
  now: () => Date.now(),
  setTimer: (callback, delayMs) => setTimeout(callback, delayMs),
  clearTimer: (timer) => clearTimeout(timer),
};

export class DeadlineScheduler {
  #timer: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly clock: SchedulerClock = systemClock) {}

  schedule(deadlineAt: number, callback: () => void): void {
    this.cancel();
    const delayMs = Math.max(0, deadlineAt - this.clock.now());
    this.#timer = this.clock.setTimer(() => {
      this.#timer = null;
      callback();
    }, delayMs);
  }

  cancel(): void {
    if (this.#timer === null) return;
    this.clock.clearTimer(this.#timer);
    this.#timer = null;
  }
}

export function remainingTime(deadlineAt: number, now: number): number {
  return Math.max(0, deadlineAt - now);
}

export function resumedDeadline(remainingMs: number, now: number): number {
  return now + Math.max(0, remainingMs);
}
