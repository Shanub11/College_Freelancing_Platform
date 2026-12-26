import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import { Scrypt } from "lucia";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { hashOtp } from "../convex/lib/otp";

/**
 * Account settings against real rows: change email (password required, both
 * addresses notified) and delete account (confirmation + password, sessions
 * invalidated, personal rows removed, history preserved).
 */

const modules = import.meta.glob("../convex/**/*.ts");
const scrypt = new Scrypt();
const PASSWORD = "OldPass!2026";

type Harness = ReturnType<typeof convexTest>;

async function seedUserWithPassword(t: Harness, email: string) {
  const userId = await t.run((ctx) => ctx.db.insert("users", { email }));
  const secret = await scrypt.hash(PASSWORD);
  await t.run((ctx) =>
    ctx.db.insert("authAccounts", {
      userId,
      provider: "password",
      providerAccountId: email,
      secret,
    })
  );
  return userId;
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

async function seedProfile(t: Harness, userId: any) {
  return await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType: "freelancer",
      firstName: "Test",
      lastName: "User",
      isVerified: true,
      totalReviews: 0,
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
}

const USER_INDEX: Record<string, string> = {
  rateLimits: "by_user_and_action",
  authSessions: "userId",
  authAccounts: "userIdAndProvider",
};

async function count(t: Harness, table: any, userId?: any) {
  return await t.run((ctx) => {
    const q = (ctx.db as any).query(table);
    if (!userId) return q.collect();
    return q
      .withIndex(USER_INDEX[table] ?? "by_user", (w: any) => w.eq("userId", userId))
      .collect();
  });
}

async function scheduledJobs(t: Harness) {
  return await t.run((ctx) =>
    (ctx.db as any).system.query("_scheduled_functions").collect()
  );
}

function jobFor(jobs: any[], name: string) {
  return jobs.find((job) => String(job.name).includes(name));
}

/**
 * Scheduled jobs start on a real timer in convex-test; give them a tick and
 * wait for completion so they finish inside this test's transaction.
 */
async function drainScheduled(t: Harness) {
  await new Promise((resolve) => setTimeout(resolve, 30));
  await t.finishInProgressScheduledFunctions();
}

describe("account settings", () => {
  describe("change password", () => {
    it("rejects the wrong current password and keeps the credential", async () => {
      const t = convexTest(schema, modules);
      const email = "pw-wrong@college.edu";
      const userId = await seedUserWithPassword(t, email);
      await seedSession(t, userId);
      const asUser = t.withIdentity({ subject: `${userId}|test-session` });

      await expect(
        asUser.action(api.accounts.changePassword, {
          currentPassword: "WrongPass!1",
          newPassword: "NewPass!2026",
        })
      ).rejects.toThrow(/incorrect/i);

      const account = await passwordAccountFor(t, userId);
      expect(await scrypt.verify(account!.secret!, PASSWORD)).toBe(true);
      expect(await scrypt.verify(account!.secret!, "NewPass!2026")).toBe(false);
      // Nothing was invalidated by a rejected attempt.
      expect(await count(t, "authSessions", userId)).toHaveLength(1);
    });

    it("swaps the credential and signs out other sessions", async () => {
      const t = convexTest(schema, modules);
      const email = "pw-change@college.edu";
      const userId = await seedUserWithPassword(t, email);
      await seedSession(t, userId);
      await seedSession(t, userId);
      const asUser = t.withIdentity({ subject: `${userId}|test-session` });

      await asUser.action(api.accounts.changePassword, {
        currentPassword: PASSWORD,
        newPassword: "NewPass!2026",
      });

      const account = await passwordAccountFor(t, userId);
      expect(await scrypt.verify(account!.secret!, "NewPass!2026")).toBe(true);
      expect(await scrypt.verify(account!.secret!, PASSWORD)).toBe(false);

      // convex-test carries no session id, so the safe branch invalidates all.
      expect(await count(t, "authSessions", userId)).toHaveLength(0);

      const audit = await t.run((ctx) =>
        ctx.db
          .query("activityLogs")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .collect()
      );
      expect(audit.some((row) => row.action === "Password Changed")).toBe(true);
      await drainScheduled(t);
    });
  });

  describe("change email", () => {
    it("requires the current password and notifies both addresses", async () => {
      const t = convexTest(schema, modules);
      const oldEmail = "old@college.edu";
      const newEmail = "new@college.edu";
      const userId = await seedUserWithPassword(t, oldEmail);
      const asUser = t.withIdentity({ subject: `${userId}|test-session` });

      await expect(
        asUser.action(api.accounts.requestEmailChange, { newEmail })
      ).rejects.toThrow(/password/i);

      await expect(
        asUser.action(api.accounts.requestEmailChange, { newEmail, password: "WrongPass!1" })
      ).rejects.toThrow(/incorrect/i);

      await asUser.action(api.accounts.requestEmailChange, { newEmail, password: PASSWORD });

      const otpRow = await t.run((ctx) =>
        ctx.db
          .query("emailVerifications")
          .withIndex("by_email", (q) => q.eq("email", newEmail))
          .first()
      );
      expect(otpRow).not.toBeNull();
      // The row holds a digest, never the emailed code.
      expect(otpRow!.otp).toMatch(/^[0-9a-f]{64}$/);

      // Re-issue a code we know so the confirmation half can be exercised.
      const code = "418205";
      await t.mutation(internal.accounts.saveEmailChangeOtp, {
        email: newEmail,
        otp: code,
        expiresAt: Date.now() + 15 * 60 * 1000,
        userId,
      });
      const stored = await t.run((ctx) =>
        ctx.db
          .query("emailVerifications")
          .withIndex("by_email", (q) => q.eq("email", newEmail))
          .first()
      );
      expect(stored!.otp).toBe(await hashOtp(code));
      expect(stored!.otp).not.toContain(code);

      await asUser.mutation(api.accounts.confirmEmailChange, {
        newEmail,
        otp: code,
      });

      const user = await t.run((ctx) => ctx.db.get(userId));
      expect(user!.email).toBe(newEmail);

      const account = await t.run((ctx) =>
        ctx.db
          .query("authAccounts")
          .withIndex("userIdAndProvider", (q) =>
            q.eq("userId", userId).eq("provider", "password")
          )
          .unique()
      );
      expect(account!.providerAccountId).toBe(newEmail);

      const jobs = await scheduledJobs(t);
      expect(jobFor(jobs, "sendEmailChangedEmail")!.args[0]).toMatchObject({
        toEmail: oldEmail,
        newEmail,
      });
      expect(jobFor(jobs, "sendEmailAddedEmail")!.args[0]).toMatchObject({
        toEmail: newEmail,
        previousEmail: oldEmail,
      });

      await drainScheduled(t);
    });

    it("rejects an address owned by another account and keeps the old email", async () => {
      const t = convexTest(schema, modules);
      const mine = "mine@college.edu";
      const taken = "taken@college.edu";
      const userId = await seedUserWithPassword(t, mine);
      await t.run((ctx) => ctx.db.insert("users", { email: taken }));
      const asUser = t.withIdentity({ subject: `${userId}|test-session` });

      await expect(
        asUser.action(api.accounts.requestEmailChange, {
          newEmail: taken,
          password: PASSWORD,
        })
      ).rejects.toThrow(/already exists/i);

      expect((await t.run((ctx) => ctx.db.get(userId)))!.email).toBe(mine);
      const otps = await t.run((ctx) => ctx.db.query("emailVerifications").collect());
      expect(otps).toHaveLength(0);
    });

    it("expires a confirmation code and consumes it once", async () => {
      const t = convexTest(schema, modules);
      const oldEmail = "otp-old@college.edu";
      const newEmail = "otp-new@college.edu";
      const userId = await seedUserWithPassword(t, oldEmail);
      const asUser = t.withIdentity({ subject: `${userId}|test-session` });

      const otpRow = async () =>
        await t.run((ctx) =>
          ctx.db
            .query("emailVerifications")
            .withIndex("by_email", (q) => q.eq("email", newEmail))
            .first()
        );

      const expiredCode = "551042";
      await t.mutation(internal.accounts.saveEmailChangeOtp, {
        email: newEmail,
        otp: expiredCode,
        expiresAt: Date.now() + 15 * 60 * 1000,
        userId,
      });
      const first = await otpRow();
      expect(first!.otp).toBe(await hashOtp(expiredCode));
      expect(first!.otp).not.toContain(expiredCode);
      await t.run((ctx) => ctx.db.patch(first!._id, { expiresAt: Date.now() - 1 }));

      await expect(
        asUser.mutation(api.accounts.confirmEmailChange, { newEmail, otp: expiredCode })
      ).rejects.toThrow(/expired/i);
      // Nothing about the account moved; the code cannot be redeemed.
      expect((await t.run((ctx) => ctx.db.get(userId)))!.email).toBe(oldEmail);

      const liveCode = "774913";
      await t.mutation(internal.accounts.saveEmailChangeOtp, {
        email: newEmail,
        otp: liveCode,
        expiresAt: Date.now() + 15 * 60 * 1000,
        userId,
      });
      // The superseded code can no longer be used…
      const superseded = await asUser.mutation(api.accounts.confirmEmailChange, {
        newEmail,
        otp: expiredCode,
      });
      expect(superseded.success).toBe(false);
      expect(superseded.error).toMatch(/invalid/i);
      // …nor can a wrong one.
      const wrong = await asUser.mutation(api.accounts.confirmEmailChange, {
        newEmail,
        otp: "000000",
      });
      expect(wrong.success).toBe(false);
      expect(wrong.error).toMatch(/invalid/i);
      expect((await t.run((ctx) => ctx.db.get(userId)))!.email).toBe(oldEmail);

      await asUser.mutation(api.accounts.confirmEmailChange, {
        newEmail,
        otp: liveCode,
      });
      expect((await t.run((ctx) => ctx.db.get(userId)))!.email).toBe(newEmail);

      // Single use: the code row is gone, so a replay cannot move the email back.
      await expect(
        asUser.mutation(api.accounts.confirmEmailChange, { newEmail, otp: liveCode })
      ).rejects.toThrow(/no confirmation code/i);
      await drainScheduled(t);
    });

    it("requires the typed current email for a Google-only account", async () => {
      const t = convexTest(schema, modules);
      const oldEmail = "googleold@college.edu";
      const newEmail = "googlenew@college.edu";
      const userId = await t.run((ctx) => ctx.db.insert("users", { email: oldEmail }));
      await t.run((ctx) =>
        ctx.db.insert("authAccounts", {
          userId, provider: "google", providerAccountId: "google-sub-2",
        })
      );
      const asUser = t.withIdentity({ subject: `${userId}|test-session` });

      const otpRows = async () =>
        await t.run((ctx) => ctx.db.query("emailVerifications").collect());

      await expect(
        asUser.action(api.accounts.requestEmailChange, { newEmail })
      ).rejects.toThrow(/email/i);
      expect(await otpRows()).toHaveLength(0);
      expect((await t.run((ctx) => ctx.db.get(userId)))!.email).toBe(oldEmail);

      await expect(
        asUser.action(api.accounts.requestEmailChange, {
          newEmail,
          confirmEmail: "someone-else@college.edu",
        })
      ).rejects.toThrow(/email/i);
      expect(await otpRows()).toHaveLength(0);
      expect((await t.run((ctx) => ctx.db.get(userId)))!.email).toBe(oldEmail);

      // Case-insensitive match is accepted.
      await asUser.action(api.accounts.requestEmailChange, {
        newEmail,
        confirmEmail: oldEmail.toUpperCase(),
      });

      const [otpRow] = await otpRows();
      expect(otpRow).toBeTruthy();
      expect(otpRow.email).toBe(newEmail);
      expect(otpRow.otp).toMatch(/^[0-9a-f]{64}$/);

      const code = "309671";
      await t.mutation(internal.accounts.saveEmailChangeOtp, {
        email: newEmail,
        otp: code,
        expiresAt: Date.now() + 15 * 60 * 1000,
        userId,
      });

      await asUser.mutation(api.accounts.confirmEmailChange, {
        newEmail,
        otp: code,
      });

      expect((await t.run((ctx) => ctx.db.get(userId)))!.email).toBe(newEmail);

      const jobs = await scheduledJobs(t);
      expect(jobFor(jobs, "sendEmailChangedEmail")!.args[0]).toMatchObject({
        toEmail: oldEmail,
        newEmail,
      });
      expect(jobFor(jobs, "sendEmailAddedEmail")!.args[0]).toMatchObject({
        toEmail: newEmail,
        previousEmail: oldEmail,
      });
      await drainScheduled(t);
    });
  });

  describe("delete account", () => {
    it("rejects bad confirmation or password, then anonymises and cleans up", async () => {
      const t = convexTest(schema, modules);
      const email = "delete@college.edu";
      const userId = await seedUserWithPassword(t, email);
      await seedProfile(t, userId);
      await seedSession(t, userId);
      const asUser = t.withIdentity({ subject: `${userId}|test-session` });

      // Personal rows that must go.
      await t.run((ctx) => ctx.db.insert("notifications", {
        userId, type: "test", message: "hello", isRead: false,
      }));
      await t.run((ctx) => ctx.db.insert("xpEvents", {
        userId, eventType: "project_completed", xpAmount: 100, createdAt: Date.now(),
      }));
      await t.run((ctx) => ctx.db.insert("badges", {
        userId, badgeType: "first_project", earnedAt: Date.now(),
      }));
      await t.run((ctx) => ctx.db.insert("skillProfiles", {
        userId, skillName: "React", totalProjectCount: 1, verifiedProjectCount: 1,
        isVerified: true, proficiencyScore: 80, lastUpdatedAt: Date.now(),
      }));
      await t.run((ctx) => ctx.db.insert("rateLimits", {
        userId, action: "message_send", timestamp: Date.now(),
      }));
      await t.run((ctx) => ctx.db.insert("passwordResetTokens", {
        userId, tokenHash: "hash", createdAt: Date.now(), expiresAt: Date.now() + 1000,
      }));
      await t.run((ctx) => ctx.db.insert("verificationRequests", {
        userId, collegeEmail: email, collegeName: "Test College", status: "pending",
      }));
      const gigId = await t.run((ctx) => ctx.db.insert("gigs", {
        freelancerId: userId, title: "Gig", description: "desc", category: "dev",
        tags: [], basePrice: 1000, deliveryTime: 3, images: [], isActive: true,
        totalOrders: 0,
      }));
      const projectId = await t.run((ctx) => ctx.db.insert("projectRequests", {
        clientId: userId, title: "Project", description: "desc", category: "dev",
        deadline: Date.now() + 1000, skills: [], status: "open", proposalCount: 0,
      }));
      const orderId = await t.run((ctx) => ctx.db.insert("orders", {
        clientId: userId, freelancerId: userId, title: "Old order", description: "done",
        price: 1000, deliveryTime: 2, status: "completed",
      }));

      await expect(
        asUser.action(api.accounts.deleteAccount, { confirmation: "delete me", password: PASSWORD })
      ).rejects.toThrow(/DELETE/);

      await expect(
        asUser.action(api.accounts.deleteAccount, { confirmation: "DELETE" })
      ).rejects.toThrow(/password/i);

      await expect(
        asUser.action(api.accounts.deleteAccount, { confirmation: "DELETE", password: "WrongPass!1" })
      ).rejects.toThrow(/incorrect/i);

      // Nothing was changed by the rejected attempts.
      expect((await t.run((ctx) => ctx.db.get(userId)))!.email).toBe(email);

      await asUser.action(api.accounts.deleteAccount, {
        confirmation: "DELETE",
        password: PASSWORD,
      });

      const user = await t.run((ctx) => ctx.db.get(userId));
      expect(user!.email).toMatch(/^deleted\+.*@collegegig\.in$/);
      expect(user!.name).toBe("Deleted User");

      const profile = await t.run((ctx) =>
        ctx.db.query("profiles").withIndex("by_user", (q) => q.eq("userId", userId)).unique()
      );
      expect(profile!.firstName).toBe("Deleted");
      expect(profile!.deletedAt).toBeTypeOf("number");

      expect(await count(t, "authSessions", userId)).toHaveLength(0);
      expect(await count(t, "authRefreshTokens")).toHaveLength(0);
      expect(await count(t, "authAccounts", userId)).toHaveLength(0);
      expect(await count(t, "notifications", userId)).toHaveLength(0);
      expect(await count(t, "xpEvents", userId)).toHaveLength(0);
      expect(await count(t, "badges", userId)).toHaveLength(0);
      expect(await count(t, "skillProfiles", userId)).toHaveLength(0);
      expect(await count(t, "rateLimits", userId)).toHaveLength(0);
      expect(await count(t, "passwordResetTokens", userId)).toHaveLength(0);
      expect(await count(t, "verificationRequests", userId)).toHaveLength(0);

      const gig = await t.run((ctx) => ctx.db.get(gigId));
      expect(gig!.isActive).toBe(false);
      const project = await t.run((ctx) => ctx.db.get(projectId));
      expect(project!.status).toBe("cancelled");

      // Financial history survives, attached to the anonymised account.
      const order = await t.run((ctx) => ctx.db.get(orderId));
      expect(order).not.toBeNull();

      const audit = await t.run((ctx) =>
        ctx.db.query("activityLogs").withIndex("by_user", (q) => q.eq("userId", userId)).collect()
      );
      expect(audit.some((row) => row.action === "Account Deleted")).toBe(true);
    });

    it("refuses to delete while an order is in progress, then succeeds once it is closed", async () => {
      const t = convexTest(schema, modules);
      const email = "delete-active@college.edu";
      const userId = await seedUserWithPassword(t, email);
      await seedProfile(t, userId);
      const asUser = t.withIdentity({ subject: `${userId}|test-session` });

      const orderId = await t.run((ctx) =>
        ctx.db.insert("orders", {
          clientId: userId,
          freelancerId: userId,
          title: "Work in flight",
          description: "Still running",
          price: 1000,
          deliveryTime: 2,
          status: "active",
        })
      );

      await expect(
        asUser.action(api.accounts.deleteAccount, {
          confirmation: "DELETE",
          password: PASSWORD,
        })
      ).rejects.toThrow(/in progress/i);

      // A refused deletion changes nothing.
      expect((await t.run((ctx) => ctx.db.get(userId)))!.email).toBe(email);
      expect(await count(t, "authAccounts", userId)).toHaveLength(1);

      await t.run((ctx) => ctx.db.patch(orderId, { status: "completed" }));

      await asUser.action(api.accounts.deleteAccount, {
        confirmation: "DELETE",
        password: PASSWORD,
      });

      expect((await t.run((ctx) => ctx.db.get(userId)))!.email).toMatch(/^deleted\+/);
      expect(await count(t, "authAccounts", userId)).toHaveLength(0);
      // The closed order survives as financial history.
      expect(await t.run((ctx) => ctx.db.get(orderId))).not.toBeNull();
    });

    it("requires the account email for a Google-only account", async () => {
      const t = convexTest(schema, modules);
      const email = "googleonly@college.edu";
      const userId = await t.run((ctx) => ctx.db.insert("users", { email }));
      await t.run((ctx) =>
        ctx.db.insert("authAccounts", {
          userId, provider: "google", providerAccountId: "google-sub-1",
        })
      );
      await seedProfile(t, userId);
      const asUser = t.withIdentity({ subject: `${userId}|test-session` });

      await expect(
        asUser.action(api.accounts.deleteAccount, { confirmation: "DELETE" })
      ).rejects.toThrow(/email/i);

      await expect(
        asUser.action(api.accounts.deleteAccount, {
          confirmation: "DELETE",
          confirmEmail: "someone-else@college.edu",
        })
      ).rejects.toThrow(/email/i);

      await asUser.action(api.accounts.deleteAccount, {
        confirmation: "DELETE",
        confirmEmail: email,
      });

      const user = await t.run((ctx) => ctx.db.get(userId));
      expect(user!.email).toMatch(/^deleted\+/);
      expect(await count(t, "authAccounts", userId)).toHaveLength(0);
    });
  });
});
