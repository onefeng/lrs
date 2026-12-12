import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { io, type Socket } from "socket.io-client";

import type {
  ApiError,
  AudioTask,
  ClientCommand,
  GameConfig,
  JudgeRoomView,
  PlayerRoleReveal,
  RoomId,
  SeatNumber,
} from "@lrs/protocol";

import { apiRequest, errorMessage } from "../lib/api";
import { JudgeAudioQueue } from "../lib/audio-queue";
import { judgeSnapshotNotices } from "../lib/judge-notices";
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
  const audioError = ref("");
  const pendingAudioTask = ref<AudioTask | null>(null);
  let socket: Socket | null = null;
  let hasConnected = false;
  let reconnectNoticePending = false;

  const audioQueue = new JudgeAudioQueue({
    received: async (task) => {
      audioError.value = "";
      await command("audio.received", { taskId: task.taskId });
    },
    completed: async (task) => {
      try {
        await command("audio.completed", { taskId: task.taskId });
      } catch (cause) {
        if (snapshot.value?.phaseInstanceId === task.phaseInstanceId) throw cause;
      }
      audioError.value = "";
      if (pendingAudioTask.value?.taskId === task.taskId) pendingAudioTask.value = null;
    },
    failed: async (task, errorCode) => {
      audioError.value = "语音播放失败，游戏已自动暂停。请检查设备后继续，系统会重试当前语音。";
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
    clearSession();
  }

  function clearSession() {
    socket?.removeAllListeners();
    socket?.disconnect();
    socket = null;
    authenticated.value = false;
    connected.value = false;
    audioLeader.value = false;
    audioQueue.setEnabled(false);
    audioQueue.clearPending();
    hasConnected = false;
    reconnectNoticePending = false;
    pendingAudioTask.value = null;
    snapshot.value = null;
  }

  function connect(): void {
    socket?.disconnect();
    socket = io({ transports: ["websocket", "polling"] });
    socket.on("session.revoked", clearSession);
    socket.on("session.principal", ({ kind }) => {
      if (kind !== "judge") clearSession();
    });
    socket.on("connect", () => {
      const reconnected = hasConnected;
      hasConnected = true;
      connected.value = true;
      error.value = "";
      if (reconnected && reconnectNoticePending) {
        reconnectNoticePending = false;
        announce("judge_reconnected.m4a");
      }
    });
    socket.on("disconnect", () => {
      const wasAudioLeader = audioLeader.value;
      connected.value = false;
      audioLeader.value = false;
      audioQueue.setEnabled(false);
      audioQueue.clearPending();
      pendingAudioTask.value = null;
      if (wasAudioLeader) {
        reconnectNoticePending = true;
        announce("judge_disconnected.m4a");
      }
    });
    socket.on("connect_error", (cause) => {
      connected.value = false;
      error.value = cause.message;
    });
    socket.on("state.snapshot", (next: JudgeRoomView) => {
      const previous = snapshot.value;
      snapshot.value = next.status === "closed" ? null : next;
      if (
        !next.audioTaskPending ||
        pendingAudioTask.value?.phaseInstanceId !== next.phaseInstanceId
      )
        pendingAudioTask.value = null;
      if (next.paused !== previous?.paused || next.status === "closed") {
        audioQueue.setEnabled(audioLeader.value && (next.status === "closed" || !next.paused));
      }
      audioQueue.retainPhase(next.phaseInstanceId);
      if (previous !== null && audioLeader.value) {
        for (const file of judgeSnapshotNotices(previous, next)) announce(file);
      }
    });
    socket.on("audio.leader", (state: { active: boolean }) => {
      audioLeader.value = state.active;
      audioQueue.setEnabled(state.active && snapshot.value?.paused !== true);
      if (state.active && pendingAudioTask.value !== null) {
        audioQueue.enqueue(pendingAudioTask.value);
      }
    });
    socket.on("audio.task", (task: AudioTask) => {
      pendingAudioTask.value = task;
      if (audioLeader.value) audioQueue.enqueue(task);
    });
  }

  function announce(file: string): void {
    void audioQueue.announce(file).catch(() => {
      audioError.value = "提示语音播放失败，请检查浏览器权限、音频文件和设备音量。";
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

  async function kickPlayer(seat: SeatNumber): Promise<void> {
    const room = snapshot.value;
    if (room === null) return;
    submitting.value = true;
    error.value = "";
    try {
      snapshot.value = await apiRequest<JudgeRoomView>(
        `/api/v1/rooms/${room.roomId}/players/${seat}`,
        { method: "DELETE" },
      );
    } catch (cause) {
      error.value = errorMessage(cause);
      throw cause;
    } finally {
      submitting.value = false;
    }
  }

  async function revealRole(seat: SeatNumber): Promise<PlayerRoleReveal> {
    const room = snapshot.value;
    if (room === null) throw new Error("房间尚未创建");
    submitting.value = true;
    error.value = "";
    try {
      return await apiRequest<PlayerRoleReveal>(
        `/api/v1/rooms/${room.roomId}/players/${seat}/role`,
      );
    } catch (cause) {
      error.value = errorMessage(cause);
      throw cause;
    } finally {
      submitting.value = false;
    }
  }

  async function command(event: string, payload: unknown = {}): Promise<void> {
    const state = snapshot.value;
    if (socket === null || !connected.value || state === null) {
      throw new Error("连接尚未就绪，请稍后重试");
    }
    submitting.value = true;
    error.value = "";
    try {
      if (event === "judge.resume" && audioLeader.value) {
        try {
          await audioQueue.announce("game_resumed.m4a");
        } catch {
          audioError.value = "恢复提示语音播放失败，游戏仍将继续。";
        }
      }
      const command: ClientCommand = {
        commandId: createCommandId(),
        roomId: state.roomId,
        expectedVersion: state.version,
        payload,
        ...(state.phaseInstanceId === null ? {} : { phaseInstanceId: state.phaseInstanceId }),
      };
      const ack = await emitWithAck(socket, event, command);
      if (!ack.ok) throw new Error(ack.error.message);

      if (event === "judge.resume" && audioLeader.value) {
        audioError.value = "";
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

  return {
    authenticated,
    snapshot,
    connected,
    submitting,
    error,
    audioLeader,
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
    kickPlayer,
    revealRole,
    command,
    testAudio,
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
