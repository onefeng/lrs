import { createHash, randomBytes } from "node:crypto";

import type { RoomId } from "@lrs/protocol";

type ConfirmationAction = "close" | "rebuild";

type Confirmation = {
  roomId: RoomId;
  action: ConfirmationAction;
  expiresAt: number;
};

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export class RoomConfirmationStore {
  readonly #confirmations = new Map<string, Confirmation>();

  constructor(
    private readonly now: () => number = Date.now,
    private readonly lifetimeMs = 60_000,
  ) {}

  issue(roomId: RoomId, action: ConfirmationAction): { token: string; expiresAt: number } {
    const token = randomBytes(32).toString("base64url");
    const expiresAt = this.now() + this.lifetimeMs;
    this.#confirmations.set(hashToken(token), { roomId, action, expiresAt });
    return { token, expiresAt };
  }

  consume(token: string, roomId: RoomId, action: ConfirmationAction): boolean {
    const tokenHash = hashToken(token);
    const confirmation = this.#confirmations.get(tokenHash);
    this.#confirmations.delete(tokenHash);
    return (
      confirmation !== undefined &&
      confirmation.roomId === roomId &&
      confirmation.action === action &&
      confirmation.expiresAt >= this.now()
    );
  }
}
