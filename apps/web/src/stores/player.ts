import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { io, type Socket } from "socket.io-client";

import type {
  ApiError,
  AudioTask,
  ClientCommand,
  PlayerActionPayload,
  PlayerRoomView,
  RoomId,
  SeatNumber,
} from "@lrs/protocol";

import { judgeSnapshotNotices } from "../lib/judge-notices";
import { JudgeAudioQueue } from "../lib/audio-queue";
import { apiRequest, errorMessage } from "../lib/api";
import { createCommandId } from "../lib/uuid";

const AUDIO_KEY = "lrs.player.audio-enabled";
const TOKEN_KEY = "lrs.player.resume-token";

type SessionView =
  { kind: "anonymous" } | { kind: "judge" } | { kind: "player"; roomId: RoomId; seat: SeatNumber };

type JoinResult = { roomId: RoomId; seat: SeatNumber; resumeToken: string };
type CommandAck = { ok: true; data: unknown } | { ok: false; error: ApiError };

export const usePlayerStore = defineStore("player", () => {
  const resumeToken = ref(localStorage.getItem(TOKEN_KEY) ?? sessionStorage.getItem(TOKEN_KEY));
  if (resumeToken.value) localStorage.setItem(TOKEN_KEY, resumeToken.value);
  sessionStorage.removeItem(TOKEN_KEY);
  window.addEventListener("storage", (event) => {
    if (event.key === TOKEN_KEY && resumeToken.value && event.newValue !== resumeToken.value)
      clearSession();
  });
  const snapshot = ref<PlayerRoomView | null>(null);
  const connected = ref(false);
  const connecting = ref(false);
  const submitting = ref(false);
  const error = ref("");
  let socket: Socket | null = null;

  const audioEnabled = ref(sessionStorage.getItem(AUDIO_KEY) === "yes");
  const audioLeader = ref(false);
  const testing = ref(false);
  const audioQueue = new JudgeAudioQueue({
    received: (task) => audioAck("audio.received", task),
    completed: (task) => audioAck("audio.completed", task),
    failed: (task, errorCode) => audioAck("audio.failed", task, errorCode),
  });
  async function audioAck(event: string, task: AudioTask, errorCode?: string) {
    const state = snapshot.value;
    if (
      !socket?.connected ||
      !state ||
      !audioLeader.value ||
      state.phaseInstanceId !== task.phaseInstanceId
    )
      return;
    const result = await emitWithAck(socket, event, {
      roomId: state.roomId,
      expectedVersion: state.version,
      commandId: createCommandId(),
      phaseInstanceId: task.phaseInstanceId,
      payload: { taskId: task.taskId, errorCode },
    });
    if (!result.ok && snapshot.value?.phaseInstanceId === task.phaseInstanceId)
      throw new Error(result.error.message);
  }
  async function enableAudio() {
    const current = socket;
    testing.value = true;
    error.value = "";
    try {
      await audioQueue.test();
      if (current === socket && current?.connected) current.emit("audio.enable");
    } catch {
      error.value = "无法播放测试音，请检查浏览器权限并重试。";
    } finally {
      testing.value = false;
    }
  }
  function stopAudio() {
    audioLeader.value = false;
    audioQueue.setEnabled(false);
    audioQueue.clearPending();
  }
  const hasSession = computed(() => resumeToken.value !== null);

  async function restore(): Promise<boolean> {
    resumeToken.value = localStorage.getItem(TOKEN_KEY);
    if (resumeToken.value === null) return false;
    try {
      const session = await apiRequest<SessionView>("/api/v1/session", {
        headers: { authorization: `Bearer ${resumeToken.value}` },
      });
      if (session.kind !== "player") {
        clearSession();
        return false;
      }
      connect();
      return true;
    } catch (cause) {
      error.value = errorMessage(cause);
      return false;
    }
  }

  async function join(roomId: string, instanceId?: string): Promise<void> {
    const claim = async () => {
      if (await restore()) return;
      if (resumeToken.value) throw new Error("暂时无法验证原座位，请重试");
      await claimSeat(roomId, instanceId);
    };
    if (navigator.locks) await navigator.locks.request(TOKEN_KEY, claim);
    else await claim();
  }
  async function claimSeat(roomId: string, instanceId?: string): Promise<void> {
    error.value = "";
    const joined = await apiRequest<JoinResult>(`/api/v1/rooms/${roomId}/join`, {
      method: "POST",
      ...(instanceId ? { headers: { "x-room-instance": instanceId } } : {}),
    });
    resumeToken.value = joined.resumeToken;
    localStorage.setItem(TOKEN_KEY, joined.resumeToken);
    connect();
  }

  function connect(): void {
    if (resumeToken.value === null) return;
    if (socket !== null) {
      if (!socket.connected && !socket.active) socket.connect();
      return;
    }
    connecting.value = true;
    socket = io({ auth: { resumeToken: resumeToken.value }, transports: ["websocket", "polling"] });
    socket.on("session.principal", ({ kind }) => {
      if (kind !== "player") {
        clearSession();
        error.value = "座位已失效，请重新加入房间";
      }
    });
    socket.on("connect", () => {
      connected.value = true;
      if (audioEnabled.value) socket?.emit("audio.enable");
      connecting.value = false;
      error.value = "";
    });
    socket.on("audio.enabled", () => {
      audioEnabled.value = true;
      sessionStorage.setItem(AUDIO_KEY, "yes");
    });
    socket.on("audio.disabled", () => {
      audioEnabled.value = false;
      sessionStorage.removeItem(AUDIO_KEY);
      stopAudio();
      error.value = "播放失败，请重新启用语音。";
    });
    socket.on("audio.leader", ({ active }) => {
      if (!active) {
        stopAudio();
        return;
      }
      audioLeader.value = true;
      audioQueue.setEnabled(snapshot.value?.phase !== "paused");
    });
    socket.on("audio.task", (task: AudioTask) => {
      if (audioLeader.value && snapshot.value?.phaseInstanceId === task.phaseInstanceId)
        audioQueue.enqueue(task);
    });
    socket.on("disconnect", () => {
      stopAudio();
      connected.value = false;
      connecting.value = false;
    });
    socket.on("connect_error", (cause) => {
      connected.value = false;
      connecting.value = false;
      error.value = cause.message;
    });
    socket.on("state.snapshot", (next: PlayerRoomView) => {
      const previous = snapshot.value;
      snapshot.value = next;
      if (next.status !== "playing" && !next.audioSeats.includes(next.self.seat)) {
        audioEnabled.value = false;
        sessionStorage.removeItem(AUDIO_KEY);
      }
      if (previous && audioLeader.value) {
        for (const file of judgeSnapshotNotices(previous, next))
          void audioQueue.announce(file).catch(() => undefined);
      }
      audioQueue.retainPhase(next.phaseInstanceId);
      if (audioLeader.value && next.phase !== previous?.phase)
        audioQueue.setEnabled(next.phase !== "paused");
    });
    socket.on("player.kicked", (payload: { message?: unknown }) => {
      clearSession();
      error.value = typeof payload.message === "string" ? payload.message : "你已被管理员移出房间";
    });
  }

  async function submit(payload: PlayerActionPayload): Promise<void> {
    const state = snapshot.value;
    if (
      socket === null ||
      !connected.value ||
      state === null ||
      (state.phaseInstanceId === null &&
        payload.type !== "remark" &&
        payload.type !== "ready" &&
        payload.type !== "leave")
    ) {
      throw new Error("连接尚未就绪，请稍后重试");
    }
    submitting.value = true;
    error.value = "";
    try {
      const command: ClientCommand = {
        commandId: createCommandId(),
        roomId: state.roomId,
        expectedVersion: state.version,
        payload,
        ...(state.phaseInstanceId === null ? {} : { phaseInstanceId: state.phaseInstanceId }),
      };
      const ack = await emitWithAck(socket, "player.action", command);
      if (!ack.ok) throw new Error(ack.error.message);
      if (payload.type === "leave") clearSession();
    } catch (cause) {
      error.value = errorMessage(cause);
      throw cause;
    } finally {
      submitting.value = false;
    }
  }

  function clearSession(): void {
    stopAudio();
    audioEnabled.value = false;
    sessionStorage.removeItem(AUDIO_KEY);
    socket?.disconnect();
    socket = null;
    connecting.value = false;
    connected.value = false;
    snapshot.value = null;
    if (localStorage.getItem(TOKEN_KEY) === resumeToken.value) localStorage.removeItem(TOKEN_KEY);
    resumeToken.value = null;
  }

  return {
    snapshot,
    connected,
    connecting,
    submitting,
    error,
    hasSession,
    audioLeader,
    audioEnabled,
    enableAudio,
    testing,
    restore,
    join,
    submit,
    clearSession,
  };
});

function emitWithAck(socket: Socket, event: string, command: ClientCommand): Promise<CommandAck> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("请求超时，请检查网络连接")), 6_000);
    socket.emit(event, command, (ack: CommandAck) => {
      window.clearTimeout(timer);
      resolve(ack);
    });
  });
}
