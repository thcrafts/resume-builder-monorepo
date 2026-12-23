import { afterEach, describe, expect, it, vi } from "vitest";
import { readRaw, readStored, writeRaw, writeStored } from "./storage";

describe("storage", () => {
  afterEach(() => vi.restoreAllMocks());

  it("round-trips values", () => {
    writeStored("rolefit-test", { a: 1 });
    expect(readStored("rolefit-test", null)).toEqual({ a: 1 });
    writeRaw("rolefit-test", null);
    expect(readRaw("rolefit-test")).toBeNull();
  });

  it("never throws when storage is blocked", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    expect(readRaw("access_token")).toBeNull();
    expect(readStored("x", "fallback")).toBe("fallback");
    expect(() => writeStored("x", 1, "session")).not.toThrow();
  });

  it("falls back on invalid JSON", () => {
    window.localStorage.setItem("rolefit-bad", "{not json");
    expect(readStored("rolefit-bad", 7)).toBe(7);
  });
});
