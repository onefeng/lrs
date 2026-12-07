import { randomBytes } from "node:crypto";

export class AdminSessionStore {
  readonly #sessions = new Set<string>();

  create(): string {
    const token = randomBytes(32).toString("base64url");
    this.#sessions.add(token);
    return token;
  }

  has(token: string | undefined): boolean {
    return token !== undefined && this.#sessions.has(token);
  }

  revoke(token: string | undefined): void {
    if (token !== undefined) this.#sessions.delete(token);
  }
}
