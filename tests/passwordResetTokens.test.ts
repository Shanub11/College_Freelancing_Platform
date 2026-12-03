import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";

const modules = import.meta.glob("../convex/**/*.ts");

async function insertUser(t: ReturnType<typeof convexTest>) {
  return await t.run((ctx) => ctx.db.insert("users", { email: "reset@college.edu" }));
}

describe("password reset token storage", () => {
  it("accepts a valid token once and rejects reuse", async () => {
    const t = convexTest(schema, modules);
    const userId = await insertUser(t);

    await t.mutation(internal.accounts.createPasswordResetToken, {
      userId,
      tokenHash: "hash-valid",
      expiresAt: Date.now() + 60_000,
    });

    const consumed = await t.mutation(internal.accounts.consumePasswordResetToken, {
      tokenHash: "hash-valid",
    });
    expect(consumed.userId).toBe(userId);

    // Single use: the same link can never be redeemed again.
    await expect(
      t.mutation(internal.accounts.consumePasswordResetToken, {
        tokenHash: "hash-valid",
      })
    ).rejects.toThrow(/already been used|invalid/i);
  });

  it("rejects an expired token", async () => {
    const t = convexTest(schema, modules);
    const userId = await insertUser(t);

    await t.mutation(internal.accounts.createPasswordResetToken, {
      userId,
      tokenHash: "hash-expired",
      expiresAt: Date.now() - 1,
    });

    await expect(
      t.mutation(internal.accounts.consumePasswordResetToken, {
        tokenHash: "hash-expired",
      })
    ).rejects.toThrow(/expired/i);
  });

  it("rejects unknown tokens", async () => {
    const t = convexTest(schema, modules);

    await expect(
      t.mutation(internal.accounts.consumePasswordResetToken, {
        tokenHash: "never-issued",
      })
    ).rejects.toThrow(/invalid/i);
  });

  it("supersedes the previous link and throttles repeated requests", async () => {
    const t = convexTest(schema, modules);
    const userId = await insertUser(t);
    const expiresAt = Date.now() + 60_000;

    await t.mutation(internal.accounts.createPasswordResetToken, {
      userId,
      tokenHash: "hash-old",
      expiresAt,
    });
    await t.mutation(internal.accounts.createPasswordResetToken, {
      userId,
      tokenHash: "hash-new",
      expiresAt,
    });

    // Requesting a new link invalidates older ones.
    await expect(
      t.mutation(internal.accounts.consumePasswordResetToken, {
        tokenHash: "hash-old",
      })
    ).rejects.toThrow(/already been used|invalid/i);
    await expect(
      t.mutation(internal.accounts.consumePasswordResetToken, {
        tokenHash: "hash-new",
      })
    ).resolves.toEqual({ userId });

    // Three requests per window: hash-old + hash-new already used two, so one
    // more is accepted and the next is throttled.
    await t.mutation(internal.accounts.createPasswordResetToken, {
      userId,
      tokenHash: "hash-3",
      expiresAt,
    });
    await expect(
      t.mutation(internal.accounts.createPasswordResetToken, {
        userId,
        tokenHash: "hash-4",
        expiresAt,
      })
    ).rejects.toThrow(/too many/i);

    // A throttled request must not invalidate the live link it refused to
    // replace, otherwise the third request's email would die silently.
    await expect(
      t.mutation(internal.accounts.consumePasswordResetToken, {
        tokenHash: "hash-3",
      })
    ).resolves.toEqual({ userId });
  });
});
