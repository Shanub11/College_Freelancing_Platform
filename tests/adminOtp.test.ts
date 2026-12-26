import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";

/**
 * Piece 3: admin bootstrap requires a verified email, OTP guesses are counted
 * in the database (wrong codes return a result instead of rolling back on a
 * throw), client verification only accepts the account's own inbox, and every
 * OTP is tied to the user who proved the address.
 */

const modules = import.meta.glob("../convex/**/*.ts");
const originalAdminEmails = process.env.ADMIN_EMAILS;
const TTL = 10 * 60 * 1000;

beforeEach(() => {
  delete process.env.BREVO_API_KEY;
  process.env.ADMIN_EMAILS = "ops@collegegig.in";
});

afterEach(() => {
  if (originalAdminEmails !== undefined) {
    process.env.ADMIN_EMAILS = originalAdminEmails;
  } else {
    delete process.env.ADMIN_EMAILS;
  }
});

type Harness = ReturnType<typeof convexTest>;

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|test-session` });
}

async function seedUser(t: Harness, email: string, verified = false) {
  return await t.run((ctx) =>
    ctx.db.insert("users", {
      email,
      ...(verified ? { emailVerificationTime: Date.now() } : {}),
    })
  );
}

async function seedProfile(
  t: Harness,
  userId: any,
  overrides: Record<string, unknown> = {}
) {
  return await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType: "client",
      firstName: "Test",
      lastName: "User",
      isVerified: false,
      totalReviews: 0,
      emailVerified: false,
      ...overrides,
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
  await t.mutation(internal.verification.saveOtp, {
    email,
    otp: code,
    expiresAt,
    userId,
  });
}

describe("admin bootstrap requires a verified email", () => {
  it("does not make an unverified admin address an admin", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "ops@collegegig.in", false);
    await seedProfile(t, userId);
    const asOps = asUser(t, userId);

    expect(await asOps.query(api.profiles.checkIsAdmin, {})).toBe(false);
    await expect(
      asOps.query(api.profiles.getPendingVerifications, {})
    ).rejects.toThrow(/not authorized/i);
    expect(
      await t.query(internal.adminHelpers.checkIsAdminById, { userId })
    ).toBe(false);
  });

  it("grants bootstrap admin once the email is verified", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "ops@collegegig.in", true);
    await seedProfile(t, userId);
    const asOps = asUser(t, userId);

    expect(await asOps.query(api.profiles.checkIsAdmin, {})).toBe(true);
    await expect(
      asOps.query(api.profiles.getPendingVerifications, {})
    ).resolves.toEqual([]);
    expect(
      await t.query(internal.adminHelpers.checkIsAdminById, { userId })
    ).toBe(true);
  });

  it("keeps profiles.isAdmin = true working even when the email is unverified", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "ops@collegegig.in", false);
    await seedProfile(t, userId, { isAdmin: true });
    const asOps = asUser(t, userId);

    expect(await asOps.query(api.profiles.checkIsAdmin, {})).toBe(true);
    await expect(
      asOps.query(api.profiles.getPendingVerifications, {})
    ).resolves.toEqual([]);
    expect(
      await t.query(internal.adminHelpers.checkIsAdminById, { userId })
    ).toBe(true);
  });
});

describe("OTP guessing is counted in the database", () => {
  it("fails the 6th guess even with the correct code", async () => {
    const t = convexTest(schema, modules);
    const email = "college@student.edu";
    const userId = await seedUser(t, email);
    await seedProfile(t, userId, { userType: "freelancer" });
    const asStudent = asUser(t, userId);
    const code = "246810";

    await issueOtp(t, email, userId, code);

    for (let i = 0; i < 5; i++) {
      const result = await asStudent.mutation(api.verification.verifyOtp, {
        email,
        otp: String(100000 + i),
      });
      expect(result.success).toBe(false);
      expect(result.error).toBeTruthy();
      if (i === 0) {
        expect((await storedOtp(t, email))!.attempts).toBe(1);
      }
    }

    // After 5 wrong codes the row is gone, so the correct code cannot work.
    expect(await storedOtp(t, email)).toBeNull();
    await expect(
      asStudent.mutation(api.verification.verifyOtp, { email, otp: code })
    ).rejects.toThrow(/too many otp attempts|no otp requested/i);

    const row = await t.run((ctx) =>
      ctx.db
        .query("emailVerifications")
        .withIndex("by_email", (q) => q.eq("email", email))
        .first()
    );
    expect(row).toBeNull();
  });

  it("returns a failure for confirmEmailChange wrong codes and deletes after 5", async () => {
    const t = convexTest(schema, modules);
    const oldEmail = "old@college.edu";
    const newEmail = "new@college.edu";
    const userId = await seedUser(t, oldEmail);
    const asUserCtx = asUser(t, userId);
    const code = "135790";

    await t.mutation(internal.accounts.saveEmailChangeOtp, {
      email: newEmail,
      otp: code,
      expiresAt: Date.now() + TTL,
      userId,
    });

    for (let i = 0; i < 5; i++) {
      const result = await asUserCtx.mutation(api.accounts.confirmEmailChange, {
        newEmail,
        otp: String(200000 + i),
      });
      expect(result.success).toBe(false);
    }

    expect(await storedOtp(t, newEmail)).toBeNull();
    expect((await t.run((ctx) => ctx.db.get(userId)))!.email).toBe(oldEmail);
    await expect(
      asUserCtx.mutation(api.accounts.confirmEmailChange, {
        newEmail,
        otp: code,
      })
    ).rejects.toThrow(/no confirmation code/i);
  });
});

describe("client OTP must match the account email", () => {
  it("rejects a code sent to another inbox and does not verify the account", async () => {
    const t = convexTest(schema, modules);
    const accountEmail = "alice@college.edu";
    const otherEmail = "other@college.edu";
    const userId = await seedUser(t, accountEmail);
    const profileId = await seedProfile(t, userId);
    const asAlice = asUser(t, userId);
    const code = "864209";

    await issueOtp(t, otherEmail, userId, code);

    await expect(
      asAlice.mutation(api.verification.verifyClientEmail, {
        email: otherEmail,
        otp: code,
      })
    ).rejects.toThrow(/different email/i);

    const profile = await t.run((ctx) => ctx.db.get(profileId));
    expect(profile!.emailVerified).toBe(false);
    expect(
      (await t.run((ctx) => ctx.db.get(userId)))!.emailVerificationTime
    ).toBeUndefined();
  });

  it("sets both profile.emailVerified and users.emailVerificationTime on success", async () => {
    const t = convexTest(schema, modules);
    const email = "Alice@College.edu";
    const userId = await seedUser(t, email);
    const profileId = await seedProfile(t, userId);
    const asAlice = asUser(t, userId);
    const code = "112233";

    await issueOtp(t, email, userId, code);

    const result = await asAlice.mutation(api.verification.verifyClientEmail, {
      email: email.toLowerCase(),
      otp: code,
    });
    expect(result.success).toBe(true);

    expect((await t.run((ctx) => ctx.db.get(profileId)))!.emailVerified).toBe(true);
    expect(
      typeof (await t.run((ctx) => ctx.db.get(userId)))!.emailVerificationTime
    ).toBe("number");
  });
});

describe("OTPs are tied to the user who proved the address", () => {
  it("rejects another user trying to use the code", async () => {
    const t = convexTest(schema, modules);
    const collegeEmail = "college@student.edu";
    const userA = await seedUser(t, "a@college.edu");
    const userB = await seedUser(t, "b@college.edu");
    const asB = asUser(t, userB);
    const code = "445566";

    await issueOtp(t, collegeEmail, userA, code);

    await expect(
      asB.mutation(api.verification.verifyOtp, {
        email: collegeEmail,
        otp: code,
      })
    ).rejects.toThrow(/no otp requested/i);

    const row = await storedOtp(t, collegeEmail);
    expect(row!.verified).toBe(false);
  });

  it("treats legacy verified rows without userId as not verified", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "legacy@student.edu");
    await seedProfile(t, userId, { userType: "freelancer" });
    const asStudent = asUser(t, userId);
    const collegeEmail = "legacy@student.edu";

    await t.run((ctx) =>
      ctx.db.insert("emailVerifications", {
        email: collegeEmail,
        otp: "",
        expiresAt: Date.now() + TTL,
        verified: true,
      })
    );

    const studentId = await t.run((ctx) => ctx.storage.store(new Blob(["s"])));
    const govtId = await t.run((ctx) => ctx.storage.store(new Blob(["g"])));

    await expect(
      asStudent.mutation(api.profiles.submitForVerification, {
        collegeName: "Test College",
        collegeEmail,
        course: "B.Tech",
        department: "CSE",
        graduationYear: 2027,
        studentId,
        govtId,
      })
    ).rejects.toThrow(/not been verified/i);
  });

  it("rejects submitForVerification when the verified email belongs to another user", async () => {
    const t = convexTest(schema, modules);
    const userA = await seedUser(t, "owner@student.edu");
    const userB = await seedUser(t, "other@student.edu");
    await seedProfile(t, userB, { userType: "freelancer" });
    const asB = asUser(t, userB);
    const collegeEmail = "shared@student.edu";

    await t.run((ctx) =>
      ctx.db.insert("emailVerifications", {
        email: collegeEmail,
        otp: "",
        expiresAt: Date.now() + TTL,
        verified: true,
        userId: userA,
      })
    );

    const studentId = await t.run((ctx) => ctx.storage.store(new Blob(["s"])));
    const govtId = await t.run((ctx) => ctx.storage.store(new Blob(["g"])));

    await expect(
      asB.mutation(api.profiles.submitForVerification, {
        collegeName: "Test College",
        collegeEmail,
        course: "B.Tech",
        department: "CSE",
        graduationYear: 2027,
        studentId,
        govtId,
      })
    ).rejects.toThrow(/not been verified/i);
  });
});
