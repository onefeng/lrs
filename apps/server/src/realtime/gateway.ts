import type { FastifyInstance } from "fastify";
import { Server as SocketServer, type Socket } from "socket.io";
import { ZodError } from "zod";

import {
  audioTaskAckPayloadSchema,
  audioTaskFailurePayloadSchema,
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
  | { kind: "judge"; token: string }
  | { kind: "player"; room: RoomRecord; player: PlayerRecord };

type SocketAuth = {
  resumeToken?: unknown;
};

type Acknowledge = (response: GameCommandAck) => void;

export class RealtimeGateway {
  readonly #io: SocketServer;
  readonly #judgeConnections = new Map<string, string>();
  readonly #playerConnections = new Map<string, number>();
  readonly #enabledPlayers = new Map<string, string>();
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

  #electSpeaker(room: RoomRecord): void {
    const seats = room.config.audioSeats;
    let next: string | null = null;
    let seat: RoomRecord["speakerSeat"] = null;
    if (!seats.length) {
      for (const [id, token] of this.#judgeConnections) {
        if (this.sessions.has(token)) {
          next = id;
          break;
        }
      }
    } else {
      const eligible = [...this.#enabledPlayers].flatMap(([id, playerId]) => {
        const player = room.players.get(playerId);
        return player?.online ? [{ id, seat: player.seat }] : [];
      });
      const current = eligible.find((candidate) => candidate.id === this.#audioLeaderId);
      const preferred = seats
        .map((n) => eligible.find((candidate) => candidate.seat === n))
        .find(Boolean);
      const emergency = room.waitingForAudio ? eligible[0] : undefined;
      const selected = room.status === "playing" ? (current ?? preferred ?? emergency) : preferred;
      next = selected?.id ?? null;
      seat = selected?.seat ?? null;
    }
    if (this.#audioLeaderId !== next) {
      if (this.#audioLeaderId)
        this.#io.sockets.sockets.get(this.#audioLeaderId)?.emit("audio.leader", { active: false });
      this.#audioLeaderId = next;
      if (next) this.#io.sockets.sockets.get(next)?.emit("audio.leader", { active: true });
    }
    if (room.speakerSeat !== seat) {
      room.speakerSeat = seat;
      room.version++;
    }
    this.games.syncHosting(room);
  }

  broadcastRoom(room: RoomRecord): void {
    this.#electSpeaker(room);
    for (const socketId of this.#judgeConnections.keys()) {
      const socket = this.#io.sockets.sockets.get(socketId);
      if (socket !== undefined) void socket.join(this.#judgeRoom(room.roomId));
    }
    this.#io.to(this.#judgeRoom(room.roomId)).emit("state.snapshot", projectForJudge(room));
    for (const player of room.players.values()) {
      this.#io
        .to(this.#playerRoom(player.id))
        .emit("state.snapshot", projectForPlayer(room, player));
    }
    const audioLeader =
      this.#audioLeaderId === null ? undefined : this.#io.sockets.sockets.get(this.#audioLeaderId);
    if (audioLeader !== undefined && room.audio.currentTask !== null) {
      audioLeader.emit("audio.task", room.audio.currentTask);
    }
  }

  revokeJudge(token: string): void {
    for (const [id, session] of this.#judgeConnections) {
      if (session !== token) continue;
      const socket = this.#io.sockets.sockets.get(id);
      socket?.emit("session.revoked");
      socket?.disconnect(true);
    }
  }

  kickPlayer(playerId: string, message = "你已被管理员移出房间"): void {
    const playerRoom = this.#playerRoom(playerId);
    this.#io.to(playerRoom).emit("player.kicked", { message });
    this.#io.in(playerRoom).disconnectSockets(true);
  }

  #resolvePrincipal(app: FastifyInstance, socket: Socket): Principal {
    const auth = socket.handshake.auth as SocketAuth;
    if (typeof auth.resumeToken === "string") {
      const match = this.rooms.findPlayerByToken(auth.resumeToken);
      if (match !== null) return { kind: "player", ...match };
      return { kind: "anonymous" };
    }

    const cookies = app.parseCookie(socket.handshake.headers.cookie ?? "");
    const signedCookie = cookies[ADMIN_SESSION_COOKIE];
    if (signedCookie !== undefined) {
      const unsigned = app.unsignCookie(signedCookie);
      if (unsigned.valid && this.sessions.has(unsigned.value))
        return { kind: "judge", token: unsigned.value };
    }
    return { kind: "anonymous" };
  }

  #handleConnection(app: FastifyInstance, socket: Socket): void {
    const principal = this.#resolvePrincipal(app, socket);
    socket.emit("session.principal", { kind: principal.kind });

    if (principal.kind === "judge") {
      this.#judgeConnections.set(socket.id, principal.token);
      socket.use((_packet, next) => {
        if (this.sessions.has(principal.token)) next();
        else socket.disconnect(true);
      });
      socket.once("disconnect", () => {
        this.#judgeConnections.delete(socket.id);
        const active = this.rooms.getActive();
        if (!active || this.#audioLeaderId !== socket.id) return;
        this.#electSpeaker(active);
        if (!this.#audioLeaderId) void this.games.handleJudgeDisconnected(active.roomId);
        else this.broadcastRoom(active);
      });
      this.#registerJudgeCommands(app, socket);
      this.#registerAudioCommands(app, socket);
      const room = this.rooms.getActive();
      if (room) this.broadcastRoom(room);
      return;
    }

    if (principal.kind !== "player") return;
    const { room, player } = principal;
    this.#registerPlayerCommands(app, socket, player.id);
    this.#registerAudioCommands(app, socket);
    socket.on("audio.enable", () => {
      if (
        this.rooms.getActive() !== room ||
        !room.players.has(player.id) ||
        !room.config.audioSeats.length
      )
        return;
      const emergency = room.status === "playing" && room.waitingForAudio && !room.speakerSeat;
      if (!room.config.audioSeats.includes(player.seat) && !emergency) return;
      this.#enabledPlayers.set(socket.id, player.id);
      socket.emit("audio.enabled");
      this.broadcastRoom(room);
    });
    void socket.join(this.#playerRoom(player.id));
    const connectionCount = (this.#playerConnections.get(player.id) ?? 0) + 1;
    this.#playerConnections.set(player.id, connectionCount);
    const updatedRoom = this.rooms.setPlayerOnline(room.roomId, player.id, true) ?? room;

    this.broadcastRoom(updatedRoom);

    socket.once("disconnect", () => {
      this.#enabledPlayers.delete(socket.id);
      const remaining = Math.max(0, (this.#playerConnections.get(player.id) ?? 1) - 1);
      if (remaining > 0) {
        this.#playerConnections.set(player.id, remaining);
        if (this.rooms.getActive() === room) this.broadcastRoom(room);
        return;
      }
      this.#playerConnections.delete(player.id);
      if (!room.players.has(player.id)) return;
      const disconnectedRoom = this.rooms.setPlayerOnline(room.roomId, player.id, false);
      if (disconnectedRoom !== null) this.broadcastRoom(disconnectedRoom);
    });
  }

  #registerJudgeCommands(app: FastifyInstance, socket: Socket): void {
    socket.on("judge.game_start", (raw: unknown, acknowledge?: Acknowledge) => {
      void this.#handle(app, acknowledge, () => this.games.start(clientCommandSchema.parse(raw)));
    });
    socket.on("judge.pause", (raw: unknown, acknowledge?: Acknowledge) => {
      void this.#handle(app, acknowledge, () => this.games.pause(clientCommandSchema.parse(raw)));
    });
    socket.on("judge.resume", (raw: unknown, acknowledge?: Acknowledge) => {
      void this.#handle(app, acknowledge, () => this.games.resume(clientCommandSchema.parse(raw)));
    });
  }

  #registerAudioCommands(app: FastifyInstance, socket: Socket): void {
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
        return this.games.failAudio(command, payload.taskId, payload.errorCode, () => {
          if (this.#enabledPlayers.delete(socket.id)) socket.emit("audio.disabled");
        });
      });
    });
  }

  #registerPlayerCommands(app: FastifyInstance, socket: Socket, playerId: string): void {
    socket.on("player.action", (raw: unknown, acknowledge?: Acknowledge) => {
      void this.#handle(app, acknowledge, async () => {
        const command = clientCommandSchema.parse(raw);
        const action = playerActionPayloadSchema.parse(command.payload);
        const result = await this.games.submitAction(playerId, command, action);
        if (
          result.ok &&
          action.type === "leave" &&
          !this.rooms.getActive()?.players.has(playerId)
        ) {
          socket
            .to(this.#playerRoom(playerId))
            .emit("player.kicked", { message: "已在其他页面退出房间" });
        }
        return result;
      });
    });
  }

  async #handle(
    app: FastifyInstance,
    acknowledge: Acknowledge | undefined,
    operation: () => Promise<GameCommandAck>,
  ): Promise<void> {
    try {
      const result = await operation();
      acknowledge?.(result);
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
