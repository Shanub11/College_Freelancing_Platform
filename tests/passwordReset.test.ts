import { describe, expect, it } from "vitest";
import { RESET_TOKEN_TTL_MS, getResetTokenState } from "../convex/lib/resetToken";
import { generateResetToken, hashResetToken } from "../convex/lib/resetTokenCrypto";

describe("password reset tokens", () => {
  it("mints a URL-safe token with 256 bits of entropy", () => {
    const token = generateResetToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(generateResetToken()).not.toBe(token);
  });

  it("stores only a deterministic SHA-256 hex hash", () => {
    const token = generateResetToken();
    const hash = hashResetToken(token);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hash).toBe(hashResetToken(token));
    expect(hash).not.toContain(token);
    expect(hashResetToken(generateResetToken())).not.toBe(hash);
  });

  it("accepts a fresh token", () => {
    const now = Date.now();
    expect(
      getResetTokenState({ expiresAt: now + RESET_TOKEN_TTL_MS }, now)
    ).toBe("valid");
  });

  it("expires after the 30 minute window", () => {
    const now = Date.now();
    expect(getResetTokenState({ expiresAt: now }, now)).toBe("expired");
    expect(getResetTokenState({ expiresAt: now - 1 }, now)).toBe("expired");
  });

  it("rejects a token that was already used — even before it expires", () => {
    const now = Date.now();
    expect(
      getResetTokenState({ expiresAt: now + RESET_TOKEN_TTL_MS, usedAt: now - 1 }, now)
    ).toBe("used");
    // A used token also stays unusable once its window has passed.
    expect(getResetTokenState({ expiresAt: now - 1, usedAt: now - 2 }, now)).toBe(
      "used"
    );
  });
});
