import { convexTest } from "convex-test";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { Scrypt } from "lucia";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { hashResetToken } from "../convex/lib/resetTokenCrypto";

/**
 * Signup email verification: hashed single-use links, expansion of the gating
 * rule to legacy accounts, and the neutral throttled resend.
 */

const modules = import.meta.glob("../convex/**/*.ts");
const scrypt = new Scrypt();
const PASSWORD = "OldPass!2026";

type Harness = ReturnType<typeof convexTest>;

const originalBrevoKey = process.env.BREVO_API_KEY;
beforeEach(() => delete process.env.BREVO_API_KEY);
afterEach(() => {
  if (originalBrevoKey !== undefined) process.env.BREVO_API_KEY = originalBrevoKey;
  vi.restoreAllMocks();
});

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function addPasswordAccount(t: Harness, userId: any, email: string) {
  const secret = await scrypt.hash(PASSWORD);
  await t.run((ctx) =>
    ctx.db.insert("authAccounts", {
      userId,
      provider: "password",
      providerAccountId: email,
      secret,
    })
  );
}

async function addProfile(t: Harness, userId: any, emailVerified?: boolean) {
  return await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType: "client",
      firstName: "Test",
      lastName: "User",
      isVerified: false,
      totalReviews: 0,
      ...(emailVerified === undefined ? {} : { emailVerified }),
    })
  );
}

async function tokensFor(t: Harness, userId: any) {
  return await t.run((ctx) =>
    ctx.db
      .query("emailVerificationTokens")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
  );
}

async function scheduledJobs(t: Harness) {
  return await t.run((ctx) =>
    (ctx.db as any).system.query("_scheduled_functions").collect()
  );
}

function verificationEmails(jobs: any[]) {
  return jobs.filter((job) => String(job.name).includes("sendEmailVerificationEmail"));
}

/** Let convex-test's real-timer scheduled jobs (and their children) finish. */
async function drain(t: Harness) {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 40));
    await t.finishInProgressScheduledFunctions();
  }
}

describe("signup email verification", () => {
  it("schedules exactly one mail, then verifies the account once", async () => {
    const t = convexTest(schema, modules);
    const email = "signup@college.edu";
    const userId = await seedUser(t, email);
    await addPasswordAccount(t, userId, email);
    const profileId = await addProfile(t, userId, false);

    await t.action(internal.emailVerificationActions.sendSignupVerification, {
      userId,
      providerType: "credentials",
    });

    const tokens = await tokensFor(t, userId);
    expect(tokens).toHaveLength(1);
    expect(tokens[0].tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(tokens[0].expiresAt).toBeGreaterThan(Date.now());
    expect(tokens[0].usedAt).toBeUndefined();

    const emails = verificationEmails(await scheduledJobs(t));
    expect(emails).toHaveLength(1);
    const url: string = emails[0].args[0].verifyUrl;
    const token = decodeURIComponent(
      url.match(/\/verify-email\?token=([A-Za-z0-9_-]+)/)![1]
    );

    // The signup trigger is idempotent while a link is in flight.
    await t.action(internal.emailVerificationActions.sendSignupVerification, {
      userId,
      providerType: "credentials",
    });
    expect(await tokensFor(t, userId)).toHaveLength(1);
    expect(verificationEmails(await scheduledJobs(t))).toHaveLength(1);

    await t.action(api.emailVerificationActions.verifyEmailToken, { token });

    const user = await t.run((ctx) => ctx.db.get(userId));
    expect(typeof user!.emailVerificationTime).toBe("number");
    const profile = await t.run((ctx) => ctx.db.get(profileId));
    expect(profile!.emailVerified).toBe(true);
    expect((await tokensFor(t, userId))[0].usedAt).toBeTypeOf("number");

    // Single use: the same link cannot be redeemed again.
    await expect(
      t.action(api.emailVerificationActions.verifyEmailToken, { token })
    ).rejects.toThrow(/already been used|already verified/i);

    await drain(t);
  });

  it("rejects an expired token without verifying", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "expired-link@college.edu");
    await addPasswordAccount(t, userId, "expired-link@college.edu");
    const profileId = await addProfile(t, userId, false);

    await t.run((ctx) =>
      ctx.db.insert("emailVerificationTokens", {
        userId,
        tokenHash: hashResetToken("expired-verification-token"),
        createdAt: Date.now() - 25 * 60 * 60 * 1000,
        expiresAt: Date.now() - 1000,
      })
    );

    await expect(
      t.action(api.emailVerificationActions.verifyEmailToken, {
        token: "expired-verification-token",
      })
    ).rejects.toThrow(/expired/i);

    expect((await t.run((ctx) => ctx.db.get(userId)))!.emailVerificationTime).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(profileId)))!.emailVerified).toBe(false);
  });

  it("rejects a token once the account is already verified", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "already@college.edu");
    await addPasswordAccount(t, userId, "already@college.edu");
    await addProfile(t, userId, true);
    await t.run((ctx) =>
      ctx.db.patch(userId, { emailVerificationTime: Date.now() })
    );
    await t.run((ctx) =>
      ctx.db.insert("emailVerificationTokens", {
        userId,
        tokenHash: hashResetToken("fresh-but-verified"),
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      })
    );

    await expect(
      t.action(api.emailVerificationActions.verifyEmailToken, {
        token: "fresh-but-verified",
      })
    ).rejects.toThrow(/already verified/i);
  });

  it("retires outstanding links when the password changes", async () => {
    const t = convexTest(schema, modules);
    const email = "credential-change@college.edu";
    const userId = await seedUser(t, email);
    await addPasswordAccount(t, userId, email);
    await addProfile(t, userId, false);
    await t.run((ctx) =>
      ctx.db.insert("emailVerificationTokens", {
        userId,
        tokenHash: hashResetToken("before-password-change"),
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      })
    );

    await t
      .withIdentity({ subject: `${userId}|test-session` })
      .action(api.accounts.changePassword, {
        currentPassword: PASSWORD,
        newPassword: "NewPass!2026",
      });

    await expect(
      t.action(api.emailVerificationActions.verifyEmailToken, {
        token: "before-password-change",
      })
    ).rejects.toThrow(/already been used/i);
    await drain(t);
  });

  it("gates project posting and ordering, while legacy accounts still pass", async () => {
    const t = convexTest(schema, modules);

    // Unverified password sign-up: it has entered the link flow, so a token
    // row exists (even if expired, the durable marker stays).
    const unverifiedId = await seedUser(t, "unverified@college.edu");
    await addPasswordAccount(t, unverifiedId, "unverified@college.edu");
    await addProfile(t, unverifiedId, false);
    await t.run((ctx) =>
      ctx.db.insert("emailVerificationTokens", {
        userId: unverifiedId,
        tokenHash: hashResetToken("pending-signup-token"),
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      })
    );
    const unverified = t.withIdentity({ subject: `${unverifiedId}|s1` });

    await expect(
      unverified.mutation(api.projects.createProject, {
        title: "short",
        description: "short",
        category: "dev",
        deadline: Date.now() + 1000,
        skills: [],
      })
    ).rejects.toThrow(/verify your email/i);

    // Legacy account: predates verification, no token row ever created, and an
    // older flow may even have written emailVerified: false.
    const legacyId = await seedUser(t, "legacy@college.edu");
    await addPasswordAccount(t, legacyId, "legacy@college.edu");
    await addProfile(t, legacyId, false);
    const legacy = t.withIdentity({ subject: `${legacyId}|s2` });

    await expect(
      legacy.mutation(api.projects.createProject, {
        title: "short",
        description: "short",
        category: "dev",
        deadline: Date.now() + 1000,
        skills: [],
      })
    ).rejects.toThrow(/at least 10 characters/i);

    // Verified account.
    const verifiedId = await seedUser(t, "verified@college.edu");
    await addPasswordAccount(t, verifiedId, "verified@college.edu");
    await addProfile(t, verifiedId, true);
    const verified = t.withIdentity({ subject: `${verifiedId}|s3` });
    await expect(
      verified.mutation(api.projects.createProject, {
        title: "short",
        description: "short",
        category: "dev",
        deadline: Date.now() + 1000,
        skills: [],
      })
    ).rejects.toThrow(/at least 10 characters/i);

    // Ordering is gated the same way (createDirectOrder checks before pricing).
    const freelancerId = await seedUser(t, "freelancer@college.edu");
    const gigId = await t.run((ctx) =>
      ctx.db.insert("gigs", {
        freelancerId,
        title: "Gig",
        description: "desc",
        category: "dev",
        tags: [],
        basePrice: 1000,
        deliveryTime: 3,
        images: [],
        isActive: true,
        totalOrders: 0,
      })
    );

    await expect(
      unverified.mutation(api.projects.createDirectOrder, {
        freelancerId,
        gigId,
        title: "Order",
        description: "desc",
        price: 1000,
        deliveryTime: 3,
      })
    ).rejects.toThrow(/verify your email/i);

    const legacyOrderError = await legacy
      .mutation(api.projects.createDirectOrder, {
        freelancerId,
        gigId,
        title: "Order",
        description: "desc",
        price: 1000,
        deliveryTime: 3,
      })
      .catch((err: any) => err.message as string);
    expect(legacyOrderError).not.toMatch(/verify your email/i);
  });

  it("resends neutrally and stops after three emails in an hour", async () => {
    const t = convexTest(schema, modules);
    const email = "resend@college.edu";
    const userId = await seedUser(t, email);
    await addPasswordAccount(t, userId, email);
    await addProfile(t, userId, false);
    const asUser = t.withIdentity({ subject: `${userId}|test-session` });

    for (let i = 0; i < 4; i++) {
      await expect(
        asUser.mutation(api.emailVerification.requestVerificationEmail, {})
      ).resolves.toBeNull();
      await drain(t);
    }

    // Three issued, the fourth throttled invisibly.
    expect(await tokensFor(t, userId)).toHaveLength(3);
    expect(verificationEmails(await scheduledJobs(t))).toHaveLength(3);
  });

  it("blocks accepting a proposal until the client verifies, then allows it", async () => {
    const t = convexTest(schema, modules);

    const clientEmail = "proposal-gate-client@college.edu";
    const clientId = await seedUser(t, clientEmail);
    await addPasswordAccount(t, clientId, clientEmail);
    const clientProfileId = await addProfile(t, clientId, false);
    // A signup link exists, so this account is in the verification flow.
    await t.run((ctx) =>
      ctx.db.insert("emailVerificationTokens", {
        userId: clientId,
        tokenHash: hashResetToken("proposal-gate-pending"),
        createdAt: Date.now(),
        expiresAt: Date.now() + 60_000,
      })
    );

    const freelancerEmail = "proposal-gate-freelancer@college.edu";
    const freelancerId = await seedUser(t, freelancerEmail);
    await addPasswordAccount(t, freelancerId, freelancerEmail);
    await t.run((ctx) =>
      ctx.db.insert("profiles", {
        userId: freelancerId,
        userType: "freelancer",
        firstName: "Free",
        lastName: "Lancer",
        isVerified: true,
        totalReviews: 0,
        isPayoutReady: true,
        razorpayAccountId: "acc_proposal_gate",
        payoutOnboardingStatus: "activated",
      })
    );

    const projectId = await t.run((ctx) =>
      ctx.db.insert("projectRequests", {
        clientId,
        title: "Build a landing page",
        description: "A long enough description for the test project",
        category: "dev",
        deadline: Date.now() + 7 * 24 * 60 * 60 * 1000,
        skills: [],
        status: "open",
        proposalCount: 1,
      })
    );
    const proposalId = await t.run((ctx) =>
      ctx.db.insert("proposals", {
        projectId,
        freelancerId,
        coverLetter: "I can build this landing page for you.",
        proposedPrice: 800,
        deliveryTime: 4,
        status: "pending",
      })
    );

    const asClient = t.withIdentity({ subject: `${clientId}|gate-session` });

    await expect(
      asClient.mutation(api.proposals.acceptProposal, { proposalId })
    ).rejects.toThrow(/verify your email/i);

    // Nothing moved: the proposal is still pending and no order exists.
    expect((await t.run((ctx) => ctx.db.get(proposalId)))!.status).toBe("pending");
    expect(await t.run((ctx) => ctx.db.query("orders").collect())).toHaveLength(0);

    await t.run((ctx) => ctx.db.patch(clientProfileId, { emailVerified: true }));

    await asClient.mutation(api.proposals.acceptProposal, { proposalId });
    expect((await t.run((ctx) => ctx.db.get(proposalId)))!.status).toBe("payment_pending");
    await drain(t);
  });
});
