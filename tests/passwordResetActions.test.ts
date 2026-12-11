import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Scrypt } from "lucia";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { hashResetToken } from "../convex/lib/resetTokenCrypto";

/**
 * End-to-end tests of the real `password.requestPasswordReset` and
 * `password.resetPassword` actions.
 *
 * Accounts are seeded exactly as the `Password` provider stores them: an
 * `authAccounts` row with `provider: "password"` and the password hashed by
 * Lucia's Scrypt (the provider's own `crypto.hashSecret`).
 *
 * The reset token is captured from the dev-mode email log, because the request
 * action intentionally never returns it. `BREVO_API_KEY` is removed for the
 * duration of these tests so the mailer logs instead of calling the network.
 */

const modules = import.meta.glob("../convex/**/*.ts");
const scrypt = new Scrypt();

const OLD_PASSWORD = "OldPass!2026";
const NEW_PASSWORD = "NewPass!2026";

type Harness = ReturnType<typeof convexTest>;

const originalBrevoKey = process.env.BREVO_API_KEY;

beforeEach(() => {
  delete process.env.BREVO_API_KEY;
});

afterEach(() => {
  if (originalBrevoKey !== undefined) {
    process.env.BREVO_API_KEY = originalBrevoKey;
  }
  vi.restoreAllMocks();
});

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function addPasswordAccount(t: Harness, userId: any, email: string, password: string) {
  const secret = await scrypt.hash(password);
  await t.run((ctx) =>
    ctx.db.insert("authAccounts", {
      userId,
      provider: "password",
      providerAccountId: email,
      secret,
    })
  );
  return secret;
}

async function addGoogleAccount(t: Harness, userId: any, googleId: string) {
  await t.run((ctx) =>
    ctx.db.insert("authAccounts", {
      userId,
      provider: "google",
      providerAccountId: googleId,
    })
  );
}

async function seedSession(t: Harness, userId: any) {
  const sessionId = await t.run((ctx) =>
    ctx.db.insert("authSessions", {
      userId,
      expirationTime: Date.now() + 24 * 60 * 60 * 1000,
    })
  );
  await t.run((ctx) =>
    ctx.db.insert("authRefreshTokens", {
      sessionId,
      expirationTime: Date.now() + 24 * 60 * 60 * 1000,
    })
  );
  return sessionId;
}

async function passwordAccountFor(t: Harness, userId: any) {
  return await t.run((ctx) =>
    ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) =>
        q.eq("userId", userId).eq("provider", "password")
      )
      .unique()
  );
}

async function googleAccountsFor(t: Harness, userId: any) {
  return await t.run((ctx) =>
    ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) =>
        q.eq("userId", userId).eq("provider", "google")
      )
      .collect()
  );
}

async function sessionsFor(t: Harness, userId: any) {
  const sessions = await t.run((ctx) =>
    ctx.db
      .query("authSessions")
      .withIndex("userId", (q) => q.eq("userId", userId))
      .collect()
  );
  let refreshTokens = 0;
  for (const session of sessions) {
    refreshTokens += await t.run((ctx) =>
      ctx.db
        .query("authRefreshTokens")
        .withIndex("sessionId", (q) => q.eq("sessionId", session._id))
        .collect()
    ).then((rows) => rows.length);
  }
  return { sessions: sessions.length, refreshTokens };
}

async function scheduledNotifications(t: Harness) {
  return await t.run((ctx) =>
    (ctx.db as any).system.query("_scheduled_functions").collect()
  );
}

function findPasswordChangedEmail(jobs: any[]) {
  return jobs.find((job) => String(job.name).includes("sendPasswordChangedEmail"));
}

/** Let convex-test's real-timer scheduled jobs finish inside the test. */
async function drainScheduled(t: Harness) {
  await new Promise((resolve) => setTimeout(resolve, 30));
  await t.finishInProgressScheduledFunctions();
}

async function resetTokensFor(t: Harness, userId?: any) {
  return await t.run((ctx) => {
    const query = ctx.db.query("passwordResetTokens");
    return userId
      ? query.withIndex("by_user", (q) => q.eq("userId", userId)).collect()
      : query.collect();
  });
}

/**
 * Requests a reset and extracts the emailed token. Returns null when no email
 * was sent (unknown email or Google-only account).
 */
async function requestToken(t: Harness, email: string): Promise<string | null> {
  const logs: string[] = [];
  const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
    logs.push(args.map((value) => String(value)).join(" "));
  });
  try {
    await t.action(api.password.requestPasswordReset, { email });
    // The reset email is scheduled, so let convex-test's real timer run it
    // before the console spy is removed and its dev-mode log is read.
    await new Promise((resolve) => setTimeout(resolve, 30));
    await t.finishInProgressScheduledFunctions();
  } finally {
    spy.mockRestore();
  }
  const match = logs.join("\n").match(/\/reset-password\?token=([A-Za-z0-9_-]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

describe("password reset actions against real Convex Auth accounts", () => {
  it("swaps the stored credential, kills sessions and burns the token", async () => {
    const t = convexTest(schema, modules);
    const email = "reset@college.edu";
    const userId = await seedUser(t, email);
    await addPasswordAccount(t, userId, email, OLD_PASSWORD);
    await seedSession(t, userId);

    const token = await requestToken(t, email);
    expect(token).toBeTruthy();

    // Exactly one reset email is queued, addressed to the account email, with
    // the same link token the row was hashed from.
    const resetEmails = (await scheduledNotifications(t)).filter((job) =>
      String(job.name).includes("sendPasswordResetEmail")
    );
    expect(resetEmails).toHaveLength(1);
    expect(resetEmails[0].args[0]).toMatchObject({ toEmail: email });
    expect(resetEmails[0].args[0].resetUrl).toContain(encodeURIComponent(token!));

    const stored = await resetTokensFor(t, userId);
    expect(stored).toHaveLength(1);
    expect(stored[0].tokenHash).toBe(hashResetToken(token!));
    expect(stored[0].usedAt).toBeUndefined();
    // Only the hash is persisted, never the raw link token.
    expect(JSON.stringify(stored)).not.toContain(token!);

    await t.action(api.password.resetPassword, { token: token!, newPassword: NEW_PASSWORD });

    // The stored credential now matches the new password and no longer the old.
    const account = await passwordAccountFor(t, userId);
    expect(account).not.toBeNull();
    expect(await scrypt.verify(account!.secret!, NEW_PASSWORD)).toBe(true);
    expect(await scrypt.verify(account!.secret!, OLD_PASSWORD)).toBe(false);

    // Every session (and its refresh token) is gone.
    expect(await sessionsFor(t, userId)).toEqual({ sessions: 0, refreshTokens: 0 });

    // The token row is marked used.
    const after = await resetTokensFor(t, userId);
    expect(after).toHaveLength(1);
    expect(typeof after[0].usedAt).toBe("number");

    // Reuse is rejected and changes nothing.
    const credentialAfterReset = (await passwordAccountFor(t, userId))!.secret;
    await expect(
      t.action(api.password.resetPassword, { token: token!, newPassword: "Hijack!2027" })
    ).rejects.toThrow(/already been used|invalid/i);

    const reused = await passwordAccountFor(t, userId);
    expect(reused!.secret).toBe(credentialAfterReset);
    expect(await scrypt.verify(reused!.secret!, NEW_PASSWORD)).toBe(true);
    expect(await scrypt.verify(reused!.secret!, "Hijack!2027")).toBe(false);

    // The owner is notified at the account email.
    const notification = findPasswordChangedEmail(await scheduledNotifications(t));
    expect(notification).toBeTruthy();
    expect(notification.args[0]).toMatchObject({ toEmail: email, method: "reset" });
    await drainScheduled(t);
  });

  it("invalidates an outstanding reset link when the password changes", async () => {
    const t = convexTest(schema, modules);
    const email = "changed-first@college.edu";
    const userId = await seedUser(t, email);
    await addPasswordAccount(t, userId, email, OLD_PASSWORD);

    const token = await requestToken(t, email);
    expect(token).toBeTruthy();

    await t.withIdentity({ subject: `${userId}|test-session` }).action(
      api.accounts.changePassword,
      { currentPassword: OLD_PASSWORD, newPassword: NEW_PASSWORD }
    );

    // The pre-change link cannot set a third password.
    await expect(
      t.action(api.password.resetPassword, {
        token: token!,
        newPassword: "Another!2027",
      })
    ).rejects.toThrow(/already been used|invalid/i);

    const account = await passwordAccountFor(t, userId);
    expect(await scrypt.verify(account!.secret!, NEW_PASSWORD)).toBe(true);
    expect(await scrypt.verify(account!.secret!, "Another!2027")).toBe(false);
    const [record] = await resetTokensFor(t, userId);
    expect(typeof record.usedAt).toBe("number");
    await drainScheduled(t);
  });

  it("notifies the owner when the password is changed from account settings", async () => {
    const t = convexTest(schema, modules);
    const email = "change@college.edu";
    const userId = await seedUser(t, email);
    await addPasswordAccount(t, userId, email, OLD_PASSWORD);

    await t
      .withIdentity({ subject: `${userId}|test-session` })
      .action(api.accounts.changePassword, {
        currentPassword: OLD_PASSWORD,
        newPassword: NEW_PASSWORD,
      });

    const account = await passwordAccountFor(t, userId);
    expect(await scrypt.verify(account!.secret!, NEW_PASSWORD)).toBe(true);

    const notification = findPasswordChangedEmail(await scheduledNotifications(t));
    expect(notification).toBeTruthy();
    expect(notification.args[0]).toMatchObject({ toEmail: email, method: "change" });
    await drainScheduled(t);
  });

  it("leaves the credential and sessions untouched for an expired token", async () => {
    const t = convexTest(schema, modules);
    const email = "expired@college.edu";
    const userId = await seedUser(t, email);
    await addPasswordAccount(t, userId, email, OLD_PASSWORD);
    await seedSession(t, userId);

    const token = await requestToken(t, email);
    expect(token).toBeTruthy();

    const [record] = await resetTokensFor(t, userId);
    await t.run((ctx) =>
      ctx.db.patch(record._id, { expiresAt: Date.now() - 1 })
    );

    await expect(
      t.action(api.password.resetPassword, { token: token!, newPassword: NEW_PASSWORD })
    ).rejects.toThrow(/expired/i);

    const account = await passwordAccountFor(t, userId);
    expect(await scrypt.verify(account!.secret!, OLD_PASSWORD)).toBe(true);
    expect(await scrypt.verify(account!.secret!, NEW_PASSWORD)).toBe(false);
    expect(await sessionsFor(t, userId)).toEqual({ sessions: 1, refreshTokens: 1 });
    const [stillThere] = await resetTokensFor(t, userId);
    expect(stillThere.usedAt).toBeUndefined();
  });

  it("returns a neutral success and creates nothing for an unknown email", async () => {
    const t = convexTest(schema, modules);

    const logs: string[] = [];
    const spy = vi.spyOn(console, "log").mockImplementation((...args: unknown[]) => {
      logs.push(args.map((value) => String(value)).join(" "));
    });
    await expect(
      t.action(api.password.requestPasswordReset, { email: "nobody@college.edu" })
    ).resolves.toBeNull();
    spy.mockRestore();

    expect(await resetTokensFor(t)).toHaveLength(0);
    expect(logs.join("\n")).not.toContain("reset-password");
    expect(await scheduledNotifications(t)).toHaveLength(0);
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(0);
  });

  it("keeps a Google account linked while resetting the password", async () => {
    const t = convexTest(schema, modules);
    const email = "both@college.edu";
    const userId = await seedUser(t, email);
    await addPasswordAccount(t, userId, email, OLD_PASSWORD);
    await addGoogleAccount(t, userId, "google-subject-both");
    await seedSession(t, userId);

    const token = await requestToken(t, email);
    expect(token).toBeTruthy();
    await t.action(api.password.resetPassword, { token: token!, newPassword: NEW_PASSWORD });

    const google = await googleAccountsFor(t, userId);
    expect(google).toHaveLength(1);
    expect(google[0].providerAccountId).toBe("google-subject-both");

    const account = await passwordAccountFor(t, userId);
    expect(await scrypt.verify(account!.secret!, NEW_PASSWORD)).toBe(true);
    expect(await sessionsFor(t, userId)).toEqual({ sessions: 0, refreshTokens: 0 });
  });

  it("updates the credential by provider account id, not by assuming it is the email", async () => {
    const t = convexTest(schema, modules);
    const email = "alias@college.edu";
    const userId = await seedUser(t, email);
    const secret = await scrypt.hash(OLD_PASSWORD);
    await t.run((ctx) =>
      ctx.db.insert("authAccounts", {
        userId,
        provider: "password",
        providerAccountId: "provider-account-42",
        secret,
      })
    );

    const token = await requestToken(t, email);
    expect(token).toBeTruthy();
    await t.action(api.password.resetPassword, { token: token!, newPassword: NEW_PASSWORD });

    const account = await t.run((ctx) =>
      ctx.db
        .query("authAccounts")
        .withIndex("providerAndAccountId", (q) =>
          q.eq("provider", "password").eq("providerAccountId", "provider-account-42")
        )
        .unique()
    );
    expect(account).not.toBeNull();
    expect(await scrypt.verify(account!.secret!, NEW_PASSWORD)).toBe(true);
    expect(await scrypt.verify(account!.secret!, OLD_PASSWORD)).toBe(false);
  });

  /**
   * A Google-only account has no password to reset, and if Google sign-in is
   * unavailable (unconfigured provider, revoked consent) it is locked out for
   * good. The emailed link therefore sets a first password on the *existing*
   * account rather than refusing.
   */
  it("lets a Google-only account set a password from the emailed link", async () => {
    const t = convexTest(schema, modules);
    const email = "googleonly@college.edu";
    const userId = await seedUser(t, email);
    await addGoogleAccount(t, userId, "google-subject-only");
    await seedSession(t, userId);

    const token = await requestToken(t, email);
    expect(token).toBeTruthy();
    expect(await scheduledNotifications(t)).toHaveLength(1);

    await t.action(api.password.resetPassword, {
      token: token!,
      newPassword: NEW_PASSWORD,
    });

    // The credential is keyed by the account email and verifies.
    const account = await passwordAccountFor(t, userId);
    expect(account).not.toBeNull();
    expect(account!.providerAccountId).toBe(email);
    expect(await scrypt.verify(account!.secret!, NEW_PASSWORD)).toBe(true);

    // The Google credential survives and no duplicate user is created.
    expect(await googleAccountsFor(t, userId)).toHaveLength(1);
    const users = await t.run((ctx) => ctx.db.query("users").collect());
    expect(users).toHaveLength(1);

    // Sessions are dropped so a stolen one cannot outlive the reset.
    expect(await sessionsFor(t, userId)).toEqual({ sessions: 0, refreshTokens: 0 });
  });

  /**
   * The reset must leave a credential the sign-in flow actually accepts. This
   * asks Convex Auth to verify the password exactly as the `Password` provider
   * does on sign-in (`retrieveAccountWithCredentials`), so a hash written in a
   * format the provider cannot read would fail here.
   */
  it("signs in with the new password after a reset, and not with the old one", async () => {
    const t = convexTest(schema, modules);
    const email = "signin-after-reset@college.edu";
    const userId = await seedUser(t, email);
    await addPasswordAccount(t, userId, email, OLD_PASSWORD);

    const verifyCredential = async (password: string) =>
      await t.mutation(internal.auth.store, {
        args: {
          type: "retrieveAccountWithCredentials",
          provider: "password",
          account: { id: email, secret: password },
        },
      } as any);

    const before = (await verifyCredential(OLD_PASSWORD)) as any;
    expect(before.user._id).toBe(userId);
    expect(await verifyCredential("NotThePassword!1")).toBe("InvalidSecret");

    const token = await requestToken(t, email);
    await t.action(api.password.resetPassword, {
      token: token!,
      newPassword: NEW_PASSWORD,
    });

    const after = (await verifyCredential(NEW_PASSWORD)) as any;
    expect(after.user._id).toBe(userId);
    expect(await verifyCredential(OLD_PASSWORD)).toBe("InvalidSecret");
    await drainScheduled(t);
  });

  it("refuses missing, malformed and unknown tokens without touching the password", async () => {
    const t = convexTest(schema, modules);
    const email = "malformed@college.edu";
    const userId = await seedUser(t, email);
    const originalSecret = await addPasswordAccount(t, userId, email, OLD_PASSWORD);

    const token = await requestToken(t, email);
    expect(token).toBeTruthy();

    // The stored record is a hash of the emailed token with a real 30 minute
    // window and no use yet; the raw token never appears in the row.
    const [record] = await resetTokensFor(t, userId);
    expect(record.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(record).not.toHaveProperty("token");
    expect(record.expiresAt).toBeGreaterThan(Date.now());
    expect(record.expiresAt).toBeLessThanOrEqual(Date.now() + 30 * 60 * 1000);
    expect(record.usedAt).toBeUndefined();

    const assertRefusedWithoutChange = async (
      candidate: string,
      reason: RegExp
    ) => {
      await expect(
        t.action(api.password.resetPassword, {
          token: candidate,
          newPassword: "Another!2027",
        })
      ).rejects.toThrow(reason);
      const account = await passwordAccountFor(t, userId);
      expect(account!.secret).toBe(originalSecret);
      expect(await scrypt.verify(account!.secret!, OLD_PASSWORD)).toBe(true);
      expect(await scrypt.verify(account!.secret!, "Another!2027")).toBe(false);
    };

    // Empty, whitespace-only and fabricated tokens never reach the store.
    await assertRefusedWithoutChange("", /invalid/i);
    await assertRefusedWithoutChange("   ", /invalid/i);
    await assertRefusedWithoutChange("not-a-real-token", /invalid/i);

    // A correctly signed link past its window is refused as expired.
    await t.run((ctx) => ctx.db.patch(record._id, { expiresAt: Date.now() - 1 }));
    await assertRefusedWithoutChange(token!, /expired/i);
    const [expired] = await resetTokensFor(t, userId);
    expect(expired.usedAt).toBeUndefined();

    // Restoring the window makes the same token work exactly once; a second
    // redemption is refused and leaves the freshly set password in place.
    await t.run((ctx) =>
      ctx.db.patch(record._id, { expiresAt: Date.now() + 60_000 })
    );
    await t.action(api.password.resetPassword, {
      token: token!,
      newPassword: NEW_PASSWORD,
    });
    const afterReset = (await passwordAccountFor(t, userId))!.secret;
    await expect(
      t.action(api.password.resetPassword, {
        token: token!,
        newPassword: "Another!2027",
      })
    ).rejects.toThrow(/already been used|invalid/i);
    const afterReuse = (await passwordAccountFor(t, userId))!.secret;
    expect(afterReuse).toBe(afterReset);
    expect(await scrypt.verify(afterReuse, NEW_PASSWORD)).toBe(true);
    expect(await scrypt.verify(afterReuse, OLD_PASSWORD)).toBe(false);
    await drainScheduled(t);
  });

  it("still refuses a fabricated token for a Google-only account", async () => {
    const t = convexTest(schema, modules);
    const email = "googleonly-bad@college.edu";
    const userId = await seedUser(t, email);
    await addGoogleAccount(t, userId, "google-subject-bad");

    await expect(
      t.action(api.password.resetPassword, {
        token: "not-a-real-token",
        newPassword: NEW_PASSWORD,
      })
    ).rejects.toThrow(/invalid/i);
    expect(await passwordAccountFor(t, userId)).toBeNull();
  });
});
