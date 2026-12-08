import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { io, type Socket } from "socket.io-client";

import type {
  ApiError,
  AudioTask,
  ClientCommand,
  GameConfig,
  JudgeRoomView,
  RoomId,
} from "@lrs/protocol";

import { apiRequest, errorMessage } from "../lib/api";
import { JudgeAudioQueue } from "../lib/audio-queue";
import { createCommandId } from "../lib/uuid";

type SessionView = { kind: "anonymous" | "judge" | "player" };
type CommandAck = { ok: true; data: unknown } | { ok: false; error: ApiError };
type Confirmation = { token: string };

export const useJudgeStore = defineStore("judge", () => {
  const authenticated = ref(false);
  const snapshot = ref<JudgeRoomView | null>(null);
  const connected = ref(false);
  const submitting = ref(false);
  const error = ref("");
  const audioLeader = ref(false);
  const audioEnabled = ref(false);
  const audioError = ref("");
  const pendingAudioTask = ref<AudioTask | null>(null);
  let socket: Socket | null = null;

  const audioQueue = new JudgeAudioQueue({
    received: async (task) => command("audio.received", { taskId: task.taskId }),
    completed: async (task) => {
      try {
        await command("audio.completed", { taskId: task.taskId });
      } catch (cause) {
        if (snapshot.value?.phaseInstanceId === task.phaseInstanceId) throw cause;
      }
      if (pendingAudioTask.value?.taskId === task.taskId) pendingAudioTask.value = null;
    },
    failed: async (task, errorCode) => {
      audioEnabled.value = false;
      audioError.value = "语音播放失败，游戏已自动暂停。请重新播放测试音后恢复。";
      await command("audio.failed", { taskId: task.taskId, errorCode });
    },
  });

  const roomFull = computed(
    () => snapshot.value !== null && snapshot.value.occupied === snapshot.value.capacity,
  );
  const allReady = computed(
    () =>
      roomFull.value &&
      snapshot.value !== null &&
      snapshot.value.players.every((player) => player.ready),
  );

  async function restore(): Promise<boolean> {
    try {
      const session = await apiRequest<SessionView>("/api/v1/session");
      authenticated.value = session.kind === "judge";
      if (authenticated.value) connect();
      return authenticated.value;
    } catch (cause) {
      error.value = errorMessage(cause);
      return false;
    }
  }

  async function login(username: string, password: string): Promise<void> {
    error.value = "";
    await apiRequest("/api/v1/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    });
    authenticated.value = true;
    connect();
  }

  async function logout(): Promise<void> {
    await apiRequest("/api/v1/auth/logout", { method: "POST" });
    socket?.disconnect();
    socket = null;
    authenticated.value = false;
    connected.value = false;
    audioEnabled.value = false;
    audioLeader.value = false;
    audioQueue.setEnabled(false);
    audioQueue.clearPending();
    pendingAudioTask.value = null;
    snapshot.value = null;
  }

  function connect(): void {
    socket?.disconnect();
    socket = io({ transports: ["websocket", "polling"] });
    socket.on("connect", () => {
      connected.value = true;
      error.value = "";
    });
    socket.on("disconnect", () => {
      connected.value = false;
      audioEnabled.value = false;
      audioQueue.setEnabled(false);
    });
    socket.on("connect_error", (cause) => {
      connected.value = false;
      error.value = cause.message;
    });
    socket.on("state.snapshot", (next: JudgeRoomView) => {
      snapshot.value = next;
      audioQueue.retainPhase(next.phaseInstanceId);
    });
    socket.on("audio.leader", (state: { active: boolean }) => {
      audioLeader.value = state.active;
      if (!state.active) {
        audioEnabled.value = false;
        audioQueue.setEnabled(false);
      }
    });
    socket.on("audio.task", (task: AudioTask) => {
      pendingAudioTask.value = task;
      if (audioEnabled.value && audioLeader.value) audioQueue.enqueue(task);
    });
  }

  async function createRoom(roomId: RoomId, config: GameConfig): Promise<void> {
    error.value = "";
    await apiRequest("/api/v1/rooms", {
      method: "POST",
      body: JSON.stringify({ roomId, config }),
    });
  }

  async function closeRoom(): Promise<void> {
    const room = snapshot.value;
    if (room === null) return;
    const confirmation = await apiRequest<Confirmation>(
      `/api/v1/rooms/${room.roomId}/confirmation`,
      { method: "POST", body: JSON.stringify({ action: "close" }) },
    );
    await apiRequest(`/api/v1/rooms/${room.roomId}`, {
      method: "DELETE",
      headers: { "x-confirmation-token": confirmation.token },
    });
    snapshot.value = null;
  }

  async function rebuildRoom(roomId: RoomId, config: GameConfig): Promise<void> {
    const room = snapshot.value;
    if (room === null) return;
    const confirmation = await apiRequest<Confirmation>(
      `/api/v1/rooms/${room.roomId}/confirmation`,
      { method: "POST", body: JSON.stringify({ action: "rebuild" }) },
    );
    await apiRequest(`/api/v1/rooms/${room.roomId}/rebuild`, {
      method: "POST",
      body: JSON.stringify({ confirmationToken: confirmation.token, roomId, config }),
    });
  }

  async function command(event: string, payload: unknown = {}): Promise<void> {
    const state = snapshot.value;
    if (socket === null || !connected.value || state === null) {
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
      const ack = await emitWithAck(socket, event, command);
      if (!ack.ok) throw new Error(ack.error.message);
      if (event === "judge.pause") audioQueue.setEnabled(false);
      if (event === "judge.resume" && audioEnabled.value) {
        audioQueue.setEnabled(true);
        if (pendingAudioTask.value !== null) audioQueue.enqueue(pendingAudioTask.value);
      }
    } catch (cause) {
      error.value = errorMessage(cause);
      throw cause;
    } finally {
      submitting.value = false;
    }
  }

  async function testAudio(): Promise<void> {
    audioError.value = "";
    try {
      await audioQueue.test();
    } catch (cause) {
      audioError.value = "测试音播放失败，请检查浏览器权限、音频文件和设备音量。";
      throw cause;
    }
  }

  async function confirmAudioReady(): Promise<void> {
    await command("judge.audio_ready", { ready: true });
    audioEnabled.value = true;
    audioError.value = "";
    audioQueue.setEnabled(true);
    if (pendingAudioTask.value !== null) audioQueue.enqueue(pendingAudioTask.value);
  }

  async function disableAudio(): Promise<void> {
    audioQueue.setEnabled(false);
    audioEnabled.value = false;
    await command("judge.audio_ready", { ready: false });
  }

  return {
    authenticated,
    snapshot,
    connected,
    submitting,
    error,
    audioLeader,
    audioEnabled,
    audioError,
    pendingAudioTask,
    roomFull,
    allReady,
    restore,
    login,
    logout,
    createRoom,
    closeRoom,
    rebuildRoom,
    command,
    testAudio,
    confirmAudioReady,
    disableAudio,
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
