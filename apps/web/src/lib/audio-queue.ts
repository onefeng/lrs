import type { AudioTask } from "@lrs/protocol";

type AudioQueueCallbacks = {
  received: (task: AudioTask) => Promise<void>;
  completed: (task: AudioTask) => Promise<void>;
  failed: (task: AudioTask, errorCode: string) => Promise<void>;
};

type PlayClip = (file: string, signal: AbortSignal) => Promise<void>;
type Wait = (milliseconds: number) => Promise<void>;
type QueueEntry =
  | { kind: "task"; task: AudioTask }
  | {
      kind: "notice";
      file: string;
      resolve: () => void;
      reject: (cause: unknown) => void;
    };

export class JudgeAudioQueue {
  readonly #queue: QueueEntry[] = [];
  readonly #queuedIds = new Set<string>();
  readonly #completedIds = new Set<string>();
  #enabled = false;
  #playing = false;
  #controller: AbortController | null = null;
  #currentTask: AudioTask | null = null;
  #keepEnabledAfterAbort = false;

  constructor(
    private readonly callbacks: AudioQueueCallbacks,
    private readonly playClip: PlayClip = playBrowserClip,
    private readonly wait: Wait = waitFor,
  ) {}

  setEnabled(enabled: boolean): void {
    this.#enabled = enabled;
    if (!enabled) this.#controller?.abort();
    if (enabled) void this.#drain();
  }

  enqueue(task: AudioTask): void {
    if (this.#completedIds.has(task.taskId) || this.#queuedIds.has(task.taskId)) return;
    this.#queuedIds.add(task.taskId);
    this.#queue.push({ kind: "task", task });
    if (this.#enabled) void this.#drain();
  }

  announce(file: string): Promise<void> {
    return new Promise((resolve, reject) => {
      this.#queue.push({ kind: "notice", file, resolve, reject });
      void this.#drain();
    });
  }

  async test(): Promise<void> {
    await this.playClip("audio_test.m4a", new AbortController().signal);
  }

  clearPending(): void {
    this.#controller?.abort();
    for (const entry of this.#queue.splice(0)) {
      if (entry.kind === "notice") {
        entry.reject(new DOMException("音频播放已中断", "AbortError"));
      }
    }
    this.#queuedIds.clear();
  }

  retainPhase(phaseInstanceId: string | null): void {
    if (this.#currentTask !== null && this.#currentTask.phaseInstanceId !== phaseInstanceId) {
      this.#keepEnabledAfterAbort = this.#enabled;
      this.#controller?.abort();
    }
    for (let index = this.#queue.length - 1; index >= 0; index -= 1) {
      const entry = this.#queue[index]!;
      if (entry.kind === "notice") continue;
      const task = entry.task;
      if (task.phaseInstanceId === phaseInstanceId) continue;
      this.#queuedIds.delete(task.taskId);
      this.#queue.splice(index, 1);
    }
  }

  async #drain(): Promise<void> {
    if (this.#playing) return;
    const entryIndex = this.#enabled
      ? 0
      : this.#queue.findIndex((entry) => entry.kind === "notice");
    if (entryIndex < 0) return;
    const entry = this.#queue.splice(entryIndex, 1)[0];
    if (entry === undefined) return;
    this.#playing = true;
    this.#currentTask = entry.kind === "task" ? entry.task : null;
    const controller = new AbortController();
    this.#controller = controller;
    try {
      if (entry.kind === "notice") {
        await this.playClip(entry.file, controller.signal);
        entry.resolve();
        return;
      }
      const task = entry.task;
      await this.callbacks.received(task);
      for (const clip of task.clips) {
        await this.playClip(clip.file, controller.signal);
        if (clip.pauseAfterMs !== undefined) await this.wait(clip.pauseAfterMs);
      }
      this.#completedIds.add(task.taskId);
      this.#queuedIds.delete(task.taskId);
      await this.callbacks.completed(task);
    } catch (error) {
      if (entry.kind === "task") this.#queuedIds.delete(entry.task.taskId);
      if (
        controller.signal.aborted ||
        (error instanceof DOMException && error.name === "AbortError")
      ) {
        this.#enabled = this.#keepEnabledAfterAbort;
        this.#keepEnabledAfterAbort = false;
        if (entry.kind === "notice") entry.reject(error);
        return;
      }
      if (entry.kind === "notice") {
        entry.reject(error);
        return;
      }
      const task = entry.task;
      this.#enabled = false;
      for (const queued of this.#queue.splice(0)) {
        if (queued.kind === "task") this.#queuedIds.delete(queued.task.taskId);
        else queued.reject(error);
      }
      const errorCode = error instanceof Error ? error.name || "AUDIO_ERROR" : "AUDIO_ERROR";
      await this.playClip("audio_error.m4a", new AbortController().signal).catch(() => undefined);
      await this.callbacks.failed(task, errorCode).catch(() => undefined);
    } finally {
      this.#playing = false;
      this.#controller = null;
      this.#currentTask = null;
      void this.#drain();
    }
  }
}

function playBrowserClip(file: string, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("音频播放已中断", "AbortError"));
      return;
    }
    const audio = new Audio(`/audio/${file}`);
    audio.preload = "auto";
    audio.addEventListener("ended", () => resolve(), { once: true });
    audio.addEventListener("error", () => reject(new DOMException("音频播放失败", "MediaError")), {
      once: true,
    });
    signal.addEventListener(
      "abort",
      () => {
        audio.pause();
        audio.currentTime = 0;
        reject(new DOMException("音频播放已中断", "AbortError"));
      },
      { once: true },
    );
    void audio.play().catch(reject);
  });
}

function waitFor(milliseconds: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, milliseconds));
}
