import { describe, expect, it, vi } from "vitest";

import type { AudioTask } from "@lrs/protocol";

import { JudgeAudioQueue } from "./audio-queue";

function task(taskId: string, files: string[]): AudioTask {
  return {
    taskId,
    phaseInstanceId: "00000000-0000-4000-8000-000000000001",
    sequence: 1,
    clips: files.map((file) => ({ file })),
    purpose: "phase_open",
    blocking: true,
  };
}

describe("judge audio queue", () => {
  it("plays tasks and clips in order while deduplicating completed tasks", async () => {
    const order: string[] = [];
    const callbacks = {
      received: vi.fn(async (value: AudioTask) => void order.push(`received:${value.taskId}`)),
      completed: vi.fn(async (value: AudioTask) => void order.push(`completed:${value.taskId}`)),
      failed: vi.fn(async (failedTask: AudioTask, errorCode: string) => {
        void failedTask;
        void errorCode;
      }),
    };
    const queue = new JudgeAudioQueue(
      callbacks,
      async (file) => void order.push(file),
      async () => undefined,
    );
    queue.setEnabled(true);
    queue.enqueue(task("00000000-0000-4000-8000-000000000002", ["a.m4a", "b.m4a"]));
    await vi.waitFor(() => expect(callbacks.completed).toHaveBeenCalledOnce());
    queue.enqueue(task("00000000-0000-4000-8000-000000000002", ["a.m4a"]));
    await Promise.resolve();

    expect(order).toEqual([
      "received:00000000-0000-4000-8000-000000000002",
      "a.m4a",
      "b.m4a",
      "completed:00000000-0000-4000-8000-000000000002",
    ]);
    expect(callbacks.failed).not.toHaveBeenCalled();
  });

  it("stops the queue and reports playback failures", async () => {
    const callbacks = {
      received: vi.fn(async () => undefined),
      completed: vi.fn(async () => undefined),
      failed: vi.fn(async (failedTask: AudioTask, errorCode: string) => {
        void failedTask;
        void errorCode;
      }),
    };
    const queue = new JudgeAudioQueue(callbacks, async () => {
      throw new DOMException("blocked", "NotAllowedError");
    });
    queue.setEnabled(true);
    queue.enqueue(task("00000000-0000-4000-8000-000000000003", ["a.m4a"]));

    await vi.waitFor(() => expect(callbacks.failed).toHaveBeenCalledOnce());
    expect(callbacks.completed).not.toHaveBeenCalled();
    expect(callbacks.failed.mock.calls[0]?.[1]).toBe("NotAllowedError");
  });

  it("cancels stale phase audio and continues with the new phase", async () => {
    const completed: string[] = [];
    const callbacks = {
      received: vi.fn(async () => undefined),
      completed: vi.fn(async (value: AudioTask) => void completed.push(value.taskId)),
      failed: vi.fn(async (failedTask: AudioTask, errorCode: string) => {
        void failedTask;
        void errorCode;
      }),
    };
    const queue = new JudgeAudioQueue(callbacks, async (file, signal) => {
      if (file !== "slow.m4a") return;
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener(
          "abort",
          () => reject(new DOMException("cancelled", "AbortError")),
          { once: true },
        );
      });
    });
    const stale = task("00000000-0000-4000-8000-000000000004", ["slow.m4a"]);
    const current = {
      ...task("00000000-0000-4000-8000-000000000005", ["next.m4a"]),
      phaseInstanceId: "00000000-0000-4000-8000-000000000006",
    };
    queue.setEnabled(true);
    queue.enqueue(stale);
    await vi.waitFor(() => expect(callbacks.received).toHaveBeenCalledOnce());
    queue.retainPhase(current.phaseInstanceId);
    queue.enqueue(current);

    await vi.waitFor(() => expect(completed).toEqual([current.taskId]));
    expect(callbacks.failed).not.toHaveBeenCalled();
  });
});
