import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { io, type Socket } from "socket.io-client";

import type { ApiError, ClientCommand, GameConfig, JudgeRoomView, RoomId } from "@lrs/protocol";

import { apiRequest, errorMessage } from "../lib/api";

type SessionView = { kind: "anonymous" | "judge" | "player" };
type CommandAck = { ok: true; data: unknown } | { ok: false; error: ApiError };
type Confirmation = { token: string };

export const useJudgeStore = defineStore("judge", () => {
  const authenticated = ref(false);
  const snapshot = ref<JudgeRoomView | null>(null);
  const connected = ref(false);
  const submitting = ref(false);
  const error = ref("");
  let socket: Socket | null = null;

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
    });
    socket.on("connect_error", (cause) => {
      connected.value = false;
      error.value = cause.message;
    });
    socket.on("state.snapshot", (next: JudgeRoomView) => {
      snapshot.value = next;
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
        commandId: crypto.randomUUID(),
        roomId: state.roomId,
        expectedVersion: state.version,
        payload,
        ...(state.phaseInstanceId === null ? {} : { phaseInstanceId: state.phaseInstanceId }),
      };
      const ack = await emitWithAck(socket, event, command);
      if (!ack.ok) throw new Error(ack.error.message);
    } catch (cause) {
      error.value = errorMessage(cause);
      throw cause;
    } finally {
      submitting.value = false;
    }
  }

  return {
    authenticated,
    snapshot,
    connected,
    submitting,
    error,
    roomFull,
    allReady,
    restore,
    login,
    logout,
    createRoom,
    closeRoom,
    rebuildRoom,
    command,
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
