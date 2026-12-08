import { describe, expect, it, vi } from "vitest";

import { createCommandId } from "./uuid";

describe("command UUID compatibility", () => {
  it("uses the native UUID implementation when available", () => {
    const randomUUID = vi.fn(() => "00000000-0000-4000-8000-000000000001");

    expect(createCommandId({ randomUUID })).toBe("00000000-0000-4000-8000-000000000001");
    expect(randomUUID).toHaveBeenCalledOnce();
  });

  it("creates a valid UUID v4 when randomUUID is unavailable", () => {
    const commandId = createCommandId({
      getRandomValues<T extends Exclude<BufferSource, ArrayBuffer>>(array: T): T {
        new Uint8Array(array.buffer, array.byteOffset, array.byteLength).fill(0xff);
        return array;
      },
    });

    expect(commandId).toBe("ffffffff-ffff-4fff-bfff-ffffffffffff");
  });

  it("still creates a UUID when Web Crypto is unavailable", () => {
    const commandId = createCommandId(null);

    expect(commandId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });
});
