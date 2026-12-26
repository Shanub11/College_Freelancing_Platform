import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { hashOtp } from "../convex/lib/otp";

/**
 * Six-digit email codes are never stored in recoverable form: the row keeps a
 * SHA-256 digest while the plaintext code exists only in the email. These tests
 * cover both OTP consumers (`verification.verifyClientEmail` for a client's
 * login address and `verification.verifyOtp` for a freelancer's college email)
 * against the same rules the plaintext version enforced: correct once, wrong
 * rejected, expired rejected, superseded rejected, replay rejected.
 */

const modules = import.meta.glob("../convex/**/*.ts");
const TTL = 10 * 60 * 1000;

type Harness = ReturnType<typeof convexTest>;

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function seedProfile(t: Harness, userId: any, userType: "client" | "freelancer") {
  return await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType,
      firstName: "Test",
      lastName: "User",
      isVerified: false,
      totalReviews: 0,
      emailVerified: false,
    })
  );
}

async function storedOtp(t: Harness, email: string) {
  return await t.run((ctx) =>
    ctx.db
      .query("emailVerifications")
      .withIndex("by_email", (q) => q.eq("email", email))
      .first()
  );
}

async function issueOtp(
  t: Harness,
  email: string,
  userId: any,
  code: string,
  expiresAt = Date.now() + TTL
) {
  await t.mutation(internal.verification.saveOtp, { email, otp: code, expiresAt, userId });
}

describe("emailed OTPs are hashed at rest", () => {
  it("stores a digest of the issued code, never the code itself", async () => {
    const t = convexTest(schema, modules);
    const email = "hash-at-rest@college.edu";
    const code = "482913";
    const userId = await seedUser(t, email);

    await issueOtp(t, email, userId, code);

    const row = await storedOtp(t, email);
    expect(row).not.toBeNull();
    expect(row!.otp).toBe(await hashOtp(code));
    expect(row!.otp).toMatch(/^[0-9a-f]{64}$/);
    expect(row!.otp).not.toContain(code);
    expect(JSON.stringify(row)).not.toContain(code);
    expect(row!.expiresAt).toBeGreaterThan(Date.now());
    expect(row!.verified).toBe(false);
  });

  it("accepts the correct code once and consumes the row", async () => {
    const t = convexTest(schema, modules);
    const email = "client-otp@college.edu";
    const userId = await seedUser(t, email);
    const profileId = await seedProfile(t, userId, "client");
    const asUser = t.withIdentity({ subject: `${userId}|otp-session` });
    const code = "135790";

    await issueOtp(t, email, userId, code);
    await expect(
      asUser.mutation(api.verification.verifyClientEmail, { email, otp: code })
    ).resolves.toEqual({ success: true });

    expect((await t.run((ctx) => ctx.db.get(profileId)))!.emailVerified).toBe(true);
    expect(
      typeof (await t.run((ctx) => ctx.db.get(userId)))!.emailVerificationTime
    ).toBe("number");
    expect(await storedOtp(t, email)).toBeNull();

    // Replaying the same code finds nothing to match.
    await expect(
      asUser.mutation(api.verification.verifyClientEmail, { email, otp: code })
    ).rejects.toThrow(/no otp requested/i);
  });

  it("rejects a wrong code and leaves the live code usable", async () => {
    const t = convexTest(schema, modules);
    const email = "client-wrong@college.edu";
    const userId = await seedUser(t, email);
    const profileId = await seedProfile(t, userId, "client");
    const asUser = t.withIdentity({ subject: `${userId}|otp-session` });

    await issueOtp(t, email, userId, "246802");

    const wrong = await asUser.mutation(api.verification.verifyClientEmail, {
      email,
      otp: "246803",
    });
    expect(wrong.success).toBe(false);
    expect(wrong.error).toMatch(/invalid otp/i);
    expect((await t.run((ctx) => ctx.db.get(profileId)))!.emailVerified).toBe(false);
    const afterWrong = await storedOtp(t, email);
    expect(afterWrong).not.toBeNull();
    expect(afterWrong!.attempts).toBe(1);

    // The correct code still works afterwards.
    await expect(
      asUser.mutation(api.verification.verifyClientEmail, { email, otp: "246802" })
    ).resolves.toEqual({ success: true });
    expect((await t.run((ctx) => ctx.db.get(profileId)))!.emailVerified).toBe(true);
  });

  it("rejects an expired code even when the digest matches", async () => {
    const t = convexTest(schema, modules);
    const email = "client-expired@college.edu";
    const userId = await seedUser(t, email);
    const profileId = await seedProfile(t, userId, "client");
    const asUser = t.withIdentity({ subject: `${userId}|otp-session` });
    const code = "978310";

    await issueOtp(t, email, userId, code, Date.now() - 1);
    expect((await storedOtp(t, email))!.otp).toBe(await hashOtp(code));

    await expect(
      asUser.mutation(api.verification.verifyClientEmail, { email, otp: code })
    ).rejects.toThrow(/expired/i);
    expect((await t.run((ctx) => ctx.db.get(profileId)))!.emailVerified).toBe(false);
  });

  it("invalidates the previous code when a new one is requested", async () => {
    const t = convexTest(schema, modules);
    const email = "client-superseded@college.edu";
    const userId = await seedUser(t, email);
    await seedProfile(t, userId, "client");
    const asUser = t.withIdentity({ subject: `${userId}|otp-session` });

    await issueOtp(t, email, userId, "111222");
    await issueOtp(t, email, userId, "333444");

    // Only one row exists, for the newest code.
    const rows = await t.run((ctx) => ctx.db.query("emailVerifications").collect());
    expect(rows).toHaveLength(1);
    expect(rows[0].otp).toBe(await hashOtp("333444"));

    const superseded = await asUser.mutation(api.verification.verifyClientEmail, {
      email,
      otp: "111222",
    });
    expect(superseded.success).toBe(false);
    expect(superseded.error).toMatch(/invalid otp/i);
    await expect(
      asUser.mutation(api.verification.verifyClientEmail, { email, otp: "333444" })
    ).resolves.toEqual({ success: true });
  });

  it("burns the freelancer college-email code but keeps the verified marker", async () => {
    const t = convexTest(schema, modules);
    const email = "college-otp@sakec.ac.in";
    const userId = await seedUser(t, email);
    await seedProfile(t, userId, "freelancer");
    const asUser = t.withIdentity({ subject: `${userId}|otp-session` });
    const code = "606060";

    await issueOtp(t, email, userId, code);
    await expect(
      asUser.mutation(api.verification.verifyOtp, { email, otp: code })
    ).resolves.toEqual({ success: true });

    // The row survives because submitting a verification request checks
    // `verified`, but the digest is gone so the code cannot be presented again.
    const row = await storedOtp(t, email);
    expect(row!.verified).toBe(true);
    expect(row!.otp).toBe("");
    const replay = await asUser.mutation(api.verification.verifyOtp, {
      email,
      otp: code,
    });
    expect(replay.success).toBe(false);
    expect(replay.error).toMatch(/invalid otp/i);
  });
});
