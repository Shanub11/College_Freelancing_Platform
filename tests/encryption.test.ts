import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { decrypt, encrypt } from "../convex/lib/encryption";

const KEY = "a".repeat(64);

describe("chat message encryption", () => {
  let previousKey: string | undefined;

  beforeAll(() => {
    previousKey = process.env.MESSAGE_ENCRYPTION_KEY;
    process.env.MESSAGE_ENCRYPTION_KEY = KEY;
  });

  afterAll(() => {
    if (previousKey === undefined) {
      delete process.env.MESSAGE_ENCRYPTION_KEY;
    } else {
      process.env.MESSAGE_ENCRYPTION_KEY = previousKey;
    }
  });

  it("round-trips plaintext including unicode", () => {
    const plaintext = "Namaste 🙏 — payment released on 12 Sep";
    const ciphertext = encrypt(plaintext);

    expect(ciphertext.startsWith("enc:")).toBe(true);
    expect(ciphertext).not.toContain("Namaste");
    expect(decrypt(ciphertext)).toBe(plaintext);
  });

  it("produces a different ciphertext for the same plaintext (fresh IV)", () => {
    expect(encrypt("hello")).not.toBe(encrypt("hello"));
  });

  it("never returns plaintext for a tampered ciphertext", () => {
    const ciphertext = encrypt("do not modify");
    const parts = ciphertext.split(":");
    const body = parts[3];
    parts[3] = body.slice(0, -2) + (body.endsWith("00") ? "01" : "00");
    const tampered = parts.join(":");

    const result = decrypt(tampered);
    expect(result).not.toBe("do not modify");
    expect(result).toBe(tampered);
  });

  it("fails closed when the key is missing", () => {
    delete process.env.MESSAGE_ENCRYPTION_KEY;
    expect(() => encrypt("hello")).toThrow(/MESSAGE_ENCRYPTION_KEY/);
    process.env.MESSAGE_ENCRYPTION_KEY = KEY;
  });
});
