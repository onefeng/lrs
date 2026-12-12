import { defineStore } from "pinia";
import { computed, ref } from "vue";
import { io, type Socket } from "socket.io-client";

import type {
  ApiError,
  ClientCommand,
  PlayerActionPayload,
  PlayerRoomView,
  RoomId,
  SeatNumber,
} from "@lrs/protocol";

import { apiRequest, errorMessage } from "../lib/api";
import { createCommandId } from "../lib/uuid";

const TOKEN_KEY = "lrs.player.resume-token";

type SessionView =
  { kind: "anonymous" } | { kind: "judge" } | { kind: "player"; roomId: RoomId; seat: SeatNumber };

type JoinResult = { roomId: RoomId; seat: SeatNumber; resumeToken: string };
type CommandAck = { ok: true; data: unknown } | { ok: false; error: ApiError };

export const usePlayerStore = defineStore("player", () => {
  const resumeToken = ref(sessionStorage.getItem(TOKEN_KEY));
  const snapshot = ref<PlayerRoomView | null>(null);
  const connected = ref(false);
  const connecting = ref(false);
  const submitting = ref(false);
  const error = ref("");
  let socket: Socket | null = null;

  const hasSession = computed(() => resumeToken.value !== null);

  async function restore(): Promise<boolean> {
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

  async function join(roomId: string): Promise<void> {
    error.value = "";
    const joined = await apiRequest<JoinResult>(`/api/v1/rooms/${roomId}/join`, {
      method: "POST",
    });
    resumeToken.value = joined.resumeToken;
    sessionStorage.setItem(TOKEN_KEY, joined.resumeToken);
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
      connecting.value = false;
      error.value = "";
    });
    socket.on("disconnect", () => {
      connected.value = false;
      connecting.value = false;
    });
    socket.on("connect_error", (cause) => {
      connected.value = false;
      connecting.value = false;
      error.value = cause.message;
    });
    socket.on("state.snapshot", (next: PlayerRoomView) => {
      snapshot.value = next;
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
      (state.phaseInstanceId === null && payload.type !== "remark")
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
    socket?.disconnect();
    socket = null;
    connecting.value = false;
    connected.value = false;
    snapshot.value = null;
    resumeToken.value = null;
    sessionStorage.removeItem(TOKEN_KEY);
  }

  return {
    snapshot,
    connected,
    connecting,
    submitting,
    error,
    hasSession,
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
