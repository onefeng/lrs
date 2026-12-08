import type { FastifyInstance } from "fastify";
import { Server as SocketServer, type Socket } from "socket.io";
import { ZodError } from "zod";

import {
  audioTaskAckPayloadSchema,
  audioTaskFailurePayloadSchema,
  audioReadyPayloadSchema,
  clientCommandSchema,
  playerActionPayloadSchema,
} from "@lrs/protocol";

import { ADMIN_SESSION_COOKIE } from "../auth/routes.js";
import type { AdminSessionStore } from "../auth/session-store.js";
import type { GameCommandAck, GameService } from "../game/game-service.js";
import { projectForJudge, projectForPlayer } from "../projection/room.js";
import type { PlayerRecord, RoomRecord, RoomRepository } from "../room/repository.js";

type Principal =
  | { kind: "anonymous" }
  | { kind: "judge" }
  | { kind: "player"; room: RoomRecord; player: PlayerRecord };

type SocketAuth = {
  resumeToken?: unknown;
};

type Acknowledge = (response: GameCommandAck) => void;

export class RealtimeGateway {
  readonly #io: SocketServer;
  readonly #judgeConnections = new Set<string>();
  readonly #playerConnections = new Map<string, number>();
  #audioLeaderId: string | null = null;

  constructor(
    app: FastifyInstance,
    private readonly rooms: RoomRepository,
    private readonly sessions: AdminSessionStore,
    private readonly games: GameService,
  ) {
    this.#io = new SocketServer(app.server, {
      serveClient: false,
      cors: { origin: false },
    });
    this.#io.on("connection", (socket) => this.#handleConnection(app, socket));
    app.addHook("onClose", async () => {
      await this.#io.close();
    });
  }

  broadcastRoom(room: RoomRecord): void {
    for (const socketId of this.#judgeConnections) {
      const socket = this.#io.sockets.sockets.get(socketId);
      if (socket !== undefined) void socket.join(this.#judgeRoom(room.roomId));
    }
    this.#io.to(this.#judgeRoom(room.roomId)).emit("state.snapshot", projectForJudge(room));
    const audioLeader =
      this.#audioLeaderId === null ? undefined : this.#io.sockets.sockets.get(this.#audioLeaderId);
    if (audioLeader !== undefined && room.audio.currentTask !== null) {
      audioLeader.emit("audio.task", room.audio.currentTask);
    }
    for (const player of room.players.values()) {
      this.#io
        .to(this.#playerRoom(player.id))
        .emit("state.snapshot", projectForPlayer(room, player));
    }
  }

  #resolvePrincipal(app: FastifyInstance, socket: Socket): Principal {
    const auth = socket.handshake.auth as SocketAuth;
    if (typeof auth.resumeToken === "string") {
      const match = this.rooms.findPlayerByToken(auth.resumeToken);
      if (match !== null) return { kind: "player", ...match };
    }

    const cookies = app.parseCookie(socket.handshake.headers.cookie ?? "");
    const signedCookie = cookies[ADMIN_SESSION_COOKIE];
    if (signedCookie !== undefined) {
      const unsigned = app.unsignCookie(signedCookie);
      if (unsigned.valid && this.sessions.has(unsigned.value)) return { kind: "judge" };
    }
    return { kind: "anonymous" };
  }

  #handleConnection(app: FastifyInstance, socket: Socket): void {
    const principal = this.#resolvePrincipal(app, socket);
    socket.emit("session.principal", { kind: principal.kind });

    if (principal.kind === "judge") {
      this.#judgeConnections.add(socket.id);
      if (this.#audioLeaderId !== null) {
        this.#io.sockets.sockets.get(this.#audioLeaderId)?.emit("audio.leader", { active: false });
      }
      this.#audioLeaderId = socket.id;
      socket.emit("audio.leader", { active: true });
      socket.once("disconnect", () => {
        this.#judgeConnections.delete(socket.id);
        if (this.#audioLeaderId !== socket.id) return;
        this.#audioLeaderId = null;
        const activeRoom = this.rooms.getActive();
        if (activeRoom !== null) void this.games.handleJudgeDisconnected(activeRoom.roomId);
      });
      this.#registerJudgeCommands(app, socket);
      const room = this.rooms.getActive();
      if (room !== null) {
        if (room.status === "playing") void this.games.handleJudgeDisconnected(room.roomId);
        void socket.join(this.#judgeRoom(room.roomId));
        socket.emit("state.snapshot", projectForJudge(room));
        if (room.audio.currentTask !== null) socket.emit("audio.task", room.audio.currentTask);
      }
      return;
    }

    if (principal.kind !== "player") return;
    const { room, player } = principal;
    this.#registerPlayerCommands(app, socket, player.id);
    void socket.join(this.#playerRoom(player.id));
    const connectionCount = (this.#playerConnections.get(player.id) ?? 0) + 1;
    this.#playerConnections.set(player.id, connectionCount);
    const updatedRoom = this.rooms.setPlayerOnline(room.roomId, player.id, true) ?? room;
    socket.emit("state.snapshot", projectForPlayer(updatedRoom, player));
    this.broadcastRoom(updatedRoom);

    socket.once("disconnect", () => {
      const remaining = Math.max(0, (this.#playerConnections.get(player.id) ?? 1) - 1);
      if (remaining > 0) {
        this.#playerConnections.set(player.id, remaining);
        return;
      }
      this.#playerConnections.delete(player.id);
      const disconnectedRoom = this.rooms.setPlayerOnline(room.roomId, player.id, false);
      if (disconnectedRoom !== null) this.broadcastRoom(disconnectedRoom);
    });
  }

  #registerJudgeCommands(app: FastifyInstance, socket: Socket): void {
    socket.on("judge.audio_ready", (raw: unknown, acknowledge?: Acknowledge) => {
      if (!this.#requireAudioLeader(socket, acknowledge)) return;
      void this.#handle(app, acknowledge, async () => {
        const command = clientCommandSchema.parse(raw);
        const payload = audioReadyPayloadSchema.parse(command.payload);
        return this.games.setAudioReady(command, payload.ready);
      });
    });
    socket.on("judge.game_start", (raw: unknown, acknowledge?: Acknowledge) => {
      void this.#handle(app, acknowledge, () => this.games.start(clientCommandSchema.parse(raw)));
    });
    socket.on("audio.received", (raw: unknown, acknowledge?: Acknowledge) => {
      if (!this.#requireAudioLeader(socket, acknowledge)) return;
      void this.#handle(app, acknowledge, async () => {
        const command = clientCommandSchema.parse(raw);
        const payload = audioTaskAckPayloadSchema.parse(command.payload);
        return this.games.receiveAudio(command, payload.taskId);
      });
    });
    socket.on("audio.completed", (raw: unknown, acknowledge?: Acknowledge) => {
      if (!this.#requireAudioLeader(socket, acknowledge)) return;
      void this.#handle(app, acknowledge, async () => {
        const command = clientCommandSchema.parse(raw);
        const payload = audioTaskAckPayloadSchema.parse(command.payload);
        return this.games.completeAudio(command, payload.taskId);
      });
    });
    socket.on("audio.failed", (raw: unknown, acknowledge?: Acknowledge) => {
      if (!this.#requireAudioLeader(socket, acknowledge)) return;
      void this.#handle(app, acknowledge, async () => {
        const command = clientCommandSchema.parse(raw);
        const payload = audioTaskFailurePayloadSchema.parse(command.payload);
        return this.games.failAudio(command, payload.taskId, payload.errorCode);
      });
    });
    socket.on("judge.pause", (raw: unknown, acknowledge?: Acknowledge) => {
      void this.#handle(app, acknowledge, () => this.games.pause(clientCommandSchema.parse(raw)));
    });
    socket.on("judge.resume", (raw: unknown, acknowledge?: Acknowledge) => {
      void this.#handle(app, acknowledge, () => this.games.resume(clientCommandSchema.parse(raw)));
    });
  }

  #registerPlayerCommands(app: FastifyInstance, socket: Socket, playerId: string): void {
    socket.on("player.action", (raw: unknown, acknowledge?: Acknowledge) => {
      void this.#handle(app, acknowledge, async () => {
        const command = clientCommandSchema.parse(raw);
        const action = playerActionPayloadSchema.parse(command.payload);
        return this.games.submitAction(playerId, command, action);
      });
    });
  }

  async #handle(
    app: FastifyInstance,
    acknowledge: Acknowledge | undefined,
    operation: () => Promise<GameCommandAck>,
  ): Promise<void> {
    try {
      acknowledge?.(await operation());
    } catch (error) {
      if (error instanceof ZodError) {
        acknowledge?.({
          ok: false,
          error: { code: "VALIDATION_ERROR", message: "请求参数不合法" },
        });
        return;
      }
      app.log.error({ err: error }, "Unhandled realtime command error");
      acknowledge?.({
        ok: false,
        error: { code: "INTERNAL_ERROR", message: "服务器内部错误" },
      });
    }
  }

  #requireAudioLeader(socket: Socket, acknowledge: Acknowledge | undefined): boolean {
    if (socket.id === this.#audioLeaderId) return true;
    acknowledge?.({
      ok: false,
      error: { code: "FORBIDDEN", message: "当前连接不是语音播放主连接" },
    });
    return false;
  }

  #judgeRoom(roomId: string): string {
    return `judge:${roomId}`;
  }

  #playerRoom(playerId: string): string {
    return `player:${playerId}`;
  }
}
