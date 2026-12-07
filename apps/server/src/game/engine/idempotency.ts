export class CommandResultCache {
  readonly #results = new Map<string, unknown>();

  has(commandId: string): boolean {
    return this.#results.has(commandId);
  }

  get<T>(commandId: string): T | undefined {
    return this.#results.get(commandId) as T | undefined;
  }

  record<T>(commandId: string, result: T): T {
    if (!this.#results.has(commandId)) this.#results.set(commandId, result);
    return this.#results.get(commandId) as T;
  }

  clear(): void {
    this.#results.clear();
  }
}

export function assertCurrentCommand(input: {
  currentPhaseInstanceId: string;
  commandPhaseInstanceId: string | undefined;
  currentVersion: number;
  expectedVersion: number;
  allowVersionDrift?: boolean;
}): void {
  if (input.commandPhaseInstanceId !== input.currentPhaseInstanceId) {
    throw new CommandGuardError("INVALID_PHASE");
  }
  const staleVersion = input.allowVersionDrift
    ? input.expectedVersion > input.currentVersion
    : input.expectedVersion !== input.currentVersion;
  if (staleVersion) {
    throw new CommandGuardError("STALE_STATE");
  }
}

export class CommandGuardError extends Error {
  constructor(readonly code: "INVALID_PHASE" | "STALE_STATE") {
    super(code);
  }
}
