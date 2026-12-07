import type { ApiError } from "@lrs/protocol";

type ApiSuccess<T> = { ok: true; data: T };
type ApiFailure = { ok: false; error: ApiError };

export class ApiClientError extends Error {
  constructor(readonly error: ApiError) {
    super(error.message);
  }
}

export async function apiRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has("content-type")) {
    headers.set("content-type", "application/json");
  }
  const response = await fetch(path, {
    ...init,
    headers,
    credentials: "same-origin",
  });
  const payload = (await response.json()) as ApiSuccess<T> | ApiFailure;
  if (!payload.ok) throw new ApiClientError(payload.error);
  return payload.data;
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiClientError) return error.error.message;
  if (error instanceof Error) return error.message;
  return "操作失败，请稍后重试";
}
