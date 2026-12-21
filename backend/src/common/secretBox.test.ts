import { describe, expect, it } from "vitest";
import { secretBox } from "./secretBox";

describe("secretBox", () => {
  it("round-trips a secret", () => {
    const stored = secretBox.encrypt("123456:ABC-telegram-token");

    expect(stored).not.toContain("telegram-token");
    expect(secretBox.isEncrypted(stored)).toBe(true);
    expect(secretBox.decrypt(stored)).toBe("123456:ABC-telegram-token");
  });

  it("produces a different value each time", () => {
    expect(secretBox.encrypt("same")).not.toBe(secretBox.encrypt("same"));
  });

  it("passes a value stored before encryption existed straight through", () => {
    expect(secretBox.isEncrypted("plain-token")).toBe(false);
    expect(secretBox.decrypt("plain-token")).toBe("plain-token");
  });

  it("refuses a value that was tampered with", () => {
    const stored = secretBox.encrypt("secret");
    const flipped = stored.slice(0, -2) + (stored.endsWith("AA") ? "BB" : "AA");

    expect(() => secretBox.decrypt(flipped)).toThrow(/could not be decrypted/);
  });
});
