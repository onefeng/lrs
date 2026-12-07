import type { FastifyInstance } from "fastify";
import { Server as SocketServer, type Socket } from "socket.io";

import { ADMIN_SESSION_COOKIE } from "../auth/routes.js";
import type { AdminSessionStore } from "../auth/session-store.js";
import { projectForJudge, projectForPlayer } from "../projection/room.js";
import type { PlayerRecord, RoomRecord, RoomRepository } from "../room/repository.js";

type Principal =
  | { kind: "anonymous" }
  | { kind: "judge" }
  | { kind: "player"; room: RoomRecord; player: PlayerRecord };

type SocketAuth = {
  resumeToken?: unknown;
};

export class RealtimeGateway {
  readonly #io: SocketServer;
  readonly #playerConnections = new Map<string, number>();

  constructor(
    app: FastifyInstance,
    private readonly rooms: RoomRepository,
    private readonly sessions: AdminSessionStore,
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
    this.#io.to(this.#judgeRoom(room.roomId)).emit("state.snapshot", projectForJudge(room));
    for (const player of room.players.values()) {
      this.#io
        .to(this.#playerRoom(player.id))
        .emit("state.snapshot", projectForPlayer(room, player));
    }
  }

  #resolvePrincipal(app: FastifyInstance, socket: Socket): Principal {
    const cookies = app.parseCookie(socket.handshake.headers.cookie ?? "");
    const signedCookie = cookies[ADMIN_SESSION_COOKIE];
    if (signedCookie !== undefined) {
      const unsigned = app.unsignCookie(signedCookie);
      if (unsigned.valid && this.sessions.has(unsigned.value)) return { kind: "judge" };
    }

    const auth = socket.handshake.auth as SocketAuth;
    if (typeof auth.resumeToken === "string") {
      const match = this.rooms.findPlayerByToken(auth.resumeToken);
      if (match !== null) return { kind: "player", ...match };
    }
    return { kind: "anonymous" };
  }

  #handleConnection(app: FastifyInstance, socket: Socket): void {
    const principal = this.#resolvePrincipal(app, socket);
    socket.emit("session.principal", { kind: principal.kind });

    if (principal.kind === "judge") {
      const room = this.rooms.getActive();
      if (room !== null) {
        void socket.join(this.#judgeRoom(room.roomId));
        socket.emit("state.snapshot", projectForJudge(room));
      }
      return;
    }

    if (principal.kind !== "player") return;
    const { room, player } = principal;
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

  #judgeRoom(roomId: string): string {
    return `judge:${roomId}`;
  }

  #playerRoom(playerId: string): string {
    return `player:${playerId}`;
  }
}
