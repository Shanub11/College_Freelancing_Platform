import { v } from "convex/values";
import {
  action,
  internalMutation,
  internalQuery,
  mutation,
  query,
  MutationCtx,
  QueryCtx,
} from "./_generated/server";
import {
  getAuthSessionId,
  getAuthUserId,
  invalidateSessions,
  modifyAccountCredentials,
  retrieveAccount,
} from "@convex-dev/auth/server";
import { api, internal } from "./_generated/api";
import { validatePasswordStrength } from "./lib/passwordPolicy";
import {
  APP_URL,
  emailShell,
  escapeHtml,
  generateOtp,
  sendTransactionalEmail,
} from "./lib/brevo";
import { Id } from "./_generated/dataModel";
import { enforceRateLimit } from "./rateLimiter";
import { isEmailVerified } from "./lib/emailVerification";

/**
 * Account lifecycle: change password, change email, delete account.
 *
 * Password verification and credential changes use Convex Auth's own helpers
 * (`retrieveAccount` / `modifyAccountCredentials`) so the hashing matches the
 * provider exactly — we never touch stored hashes ourselves.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const OTP_TTL_MS = 15 * 60 * 1000;

const ACTIVE_ORDER_STATUSES = [
  "pending_payment",
  "active",
  "in_progress",
  "submitted",
  "delivered",
  "revision_requested",
  "disputed",
] as const;

async function getProfileForUser(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">
) {
  return ctx.db
    .query("profiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
}

// ─── Reads ───────────────────────────────────────────────────────────────────

/**
 * Start the "forgot password" flow on the server.
 *
 * The browser must not be able to tell whether an email is registered, and an
 * unknown email must not produce a rejected Convex call (the client library
 * logs every rejection to the browser console). So the reset sign-in — which
 * Convex Auth rejects with `InvalidAccountId` for unknown accounts — runs
 * inside this action and any failure is swallowed here. The caller always gets
 * the same successful result.
 */
export const requestPasswordResetCode = action({
  args: { email: v.string() },
  returns: v.null(),
  handler: async (ctx, { email }) => {
    const value = email.trim();
    if (!value) return null;

    try {
      await ctx.runAction(api.auth.signIn, {
        provider: "password",
        params: { flow: "reset", email: value },
      });
    } catch {
      // Unknown account (or a delivery failure): never surface it to the caller.
    }

    return null;
  },
});

export const getPasswordAccount = internalQuery({
  args: { userId: v.id("users") },
  returns: v.union(v.null(), v.object({ accountId: v.string() })),
  handler: async (ctx, args) => {
    const account = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) =>
        q.eq("userId", args.userId).eq("provider", "password")
      )
      .first();
    return account ? { accountId: account.providerAccountId } : null;
  },
});

/** Everything the Settings tab needs about the signed-in account. */
export const getMyAccount = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      email: v.union(v.null(), v.string()),
      emailVerified: v.boolean(),
      isSuspended: v.boolean(),
      hasPassword: v.boolean(),
      memberSince: v.optional(v.number()),
    })
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const user = await ctx.db.get(userId);
    const profile = await getProfileForUser(ctx, userId);
    const passwordAccount = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) =>
        q.eq("userId", userId).eq("provider", "password")
      )
      .first();

    return {
      email: user?.email ?? null,
      emailVerified: await isEmailVerified(ctx, userId, profile),
      isSuspended: profile?.isSuspended === true,
      hasPassword: !!passwordAccount,
      memberSince: user?._creationTime,
    };
  },
});

// ─── Change password ─────────────────────────────────────────────────────────

export const changePassword = action({
  args: {
    currentPassword: v.string(),
    newPassword: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("You must be signed in to change your password.");

    validatePasswordStrength(args.newPassword);

    if (args.currentPassword === args.newPassword) {
      throw new Error("Your new password must be different from the current one.");
    }

    const account = await ctx.runQuery(internal.accounts.getPasswordAccount, {
      userId,
    });
    if (!account) {
      throw new Error(
        "This account signs in with Google, so there is no password to change."
      );
    }

    try {
      await retrieveAccount(ctx, {
        provider: "password",
        account: {
          id: account.accountId,
          secret: args.currentPassword,
        },
      });
    } catch {
      throw new Error("Current password is incorrect.");
    }

    await modifyAccountCredentials(ctx, {
      provider: "password",
      account: { id: account.accountId, secret: args.newPassword },
    });

    // Sign out every other device; keep the current session alive.
    const currentSessionId = await getAuthSessionId(ctx);
    await invalidateSessions(ctx, {
      userId,
      except: currentSessionId ? [currentSessionId] : [],
    });

    await ctx.runMutation(internal.accounts.logAccountEvent, {
      userId,
      action: "Password Changed",
      details: "Password changed; all sessions invalidated.",
    });

    return null;
  },
});

// ─── Change email ────────────────────────────────────────────────────────────

/** Consumes one OTP-send token for the caller (shared with verification.ts). */
export const consumeOtpSend = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await enforceRateLimit(
      ctx,
      args.userId,
      "otp_send",
      5,
      60 * 60 * 1000,
      "You have requested too many verification codes. Please try again in an hour."
    );
    return null;
  },
});

export const requestEmailChange = action({
  args: { newEmail: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("You must be signed in to change your email.");

    const newEmail = args.newEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(newEmail)) throw new Error("Enter a valid email address.");

    const currentEmail = await ctx.runQuery(internal.accounts.getUserEmail, {
      userId,
    });
    if (!currentEmail) throw new Error("Your account has no email on file.");
    if (currentEmail.toLowerCase() === newEmail) {
      throw new Error("This is already your email address.");
    }

    const taken = await ctx.runQuery(internal.accounts.isEmailTaken, {
      email: newEmail,
      exceptUserId: userId,
    });
    if (taken) {
      throw new Error("An account with this email already exists.");
    }

    // Only spend the caller's OTP quota once the change can actually proceed.
    await ctx.runMutation(internal.accounts.consumeOtpSend, { userId });

    const otp = generateOtp();
    const expiresAt = Date.now() + OTP_TTL_MS;

    await ctx.runMutation(internal.accounts.saveEmailChangeOtp, {
      email: newEmail,
      otp,
      expiresAt,
      userId,
    });

    await sendTransactionalEmail({
      to: newEmail,
      subject: "Confirm your new CollegeGig email",
      html: emailShell(
        "Confirm your new email",
        `<p>Hi,</p>
         <p>Use this code to confirm <strong>${escapeHtml(newEmail)}</strong> as the email address for your CollegeGig account:</p>
         <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px;text-align:center;margin:20px 0;">
           <p style="margin:0;font-size:30px;font-weight:700;letter-spacing:0.25em;color:#111827;">${escapeHtml(otp)}</p>
         </div>
         <p style="font-size:14px;color:#6b7280;">This code expires in 15 minutes. Your current email stays active until you confirm.</p>`,
        `${APP_URL}/dashboard?tab=settings`,
        "Open Settings"
      ),
    });

    return null;
  },
});

export const getUserEmail = internalQuery({
  args: { userId: v.id("users") },
  returns: v.union(v.null(), v.string()),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    return user?.email ?? null;
  },
});

export const isEmailTaken = internalQuery({
  args: { email: v.string(), exceptUserId: v.id("users") },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", args.email))
      .first();
    return !!existing && existing._id !== args.exceptUserId;
  },
});

export const saveEmailChangeOtp = internalMutation({
  args: {
    email: v.string(),
    otp: v.string(),
    expiresAt: v.number(),
    userId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("emailVerifications")
      .withIndex("by_email", (q) => q.eq("email", args.email))
      .collect();
    for (const record of existing) {
      await ctx.db.delete(record._id);
    }
    await ctx.db.insert("emailVerifications", {
      email: args.email,
      otp: args.otp,
      expiresAt: args.expiresAt,
      verified: false,
    });

    await ctx.db.insert("activityLogs", {
      action: "Email Change Requested",
      details: `Email change requested to ${args.email}`,
      userId: args.userId,
      timestamp: Date.now(),
    });

    return null;
  },
});

export const confirmEmailChange = mutation({
  args: { newEmail: v.string(), otp: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("You must be signed in to change your email.");

    const newEmail = args.newEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(newEmail)) throw new Error("Enter a valid email address.");

    const record = await ctx.db
      .query("emailVerifications")
      .withIndex("by_email", (q) => q.eq("email", newEmail))
      .first();

    if (!record) throw new Error("No confirmation code was requested for this email.");
    if (Date.now() > record.expiresAt) {
      await ctx.db.delete(record._id);
      throw new Error("The confirmation code has expired. Request a new one.");
    }
    if (record.otp !== args.otp) throw new Error("Invalid confirmation code.");

    const duplicate = await ctx.db
      .query("users")
      .withIndex("email", (q) => q.eq("email", newEmail))
      .first();
    if (duplicate && duplicate._id !== userId) {
      throw new Error("An account with this email already exists.");
    }

    const user = await ctx.db.get(userId);
    const previousEmail = user?.email;

    // Move both the identity record and the password/social login account.
    const accounts = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) => q.eq("userId", userId))
      .collect();
    for (const account of accounts) {
      if (account.provider === "password") {
        await ctx.db.patch(account._id, { providerAccountId: newEmail });
      }
    }

    await ctx.db.patch(userId, { email: newEmail });

    const profile = await getProfileForUser(ctx, userId);
    if (profile) {
      await ctx.db.patch(profile._id, {
        emailVerified: true,
        collegeEmail:
          profile.userType === "freelancer" && !profile.collegeEmail
            ? newEmail
            : profile.collegeEmail,
      });
    }

    await ctx.db.delete(record._id);

    await ctx.db.insert("activityLogs", {
      action: "Email Changed",
      details: `Account email changed from ${previousEmail ?? "unknown"} to ${newEmail}`,
      userId,
      timestamp: Date.now(),
    });

    if (previousEmail) {
      await ctx.scheduler.runAfter(0, internal.email.sendEmailChangedEmail, {
        toEmail: previousEmail,
        newEmail,
      });
    }

    return null;
  },
});

// ─── Delete account ──────────────────────────────────────────────────────────

async function deleteAuthRecords(ctx: MutationCtx, userId: Id<"users">) {
  const sessions = await ctx.db
    .query("authSessions")
    .withIndex("userId", (q) => q.eq("userId", userId))
    .collect();

  for (const session of sessions) {
    const tokens = await ctx.db
      .query("authRefreshTokens")
      .withIndex("sessionId", (q) => q.eq("sessionId", session._id))
      .collect();
    for (const token of tokens) {
      await ctx.db.delete(token._id);
    }
    await ctx.db.delete(session._id);
  }

  const accounts = await ctx.db
    .query("authAccounts")
    .withIndex("userIdAndProvider", (q) => q.eq("userId", userId))
    .collect();
  for (const account of accounts) {
    await ctx.db.delete(account._id);
  }
}

export const performAccountDeletion = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await getProfileForUser(ctx, args.userId);

    if (profile) {
      const clientOrders = await ctx.db
        .query("orders")
        .withIndex("by_client", (q) => q.eq("clientId", args.userId))
        .collect();
      const freelancerOrders = await ctx.db
        .query("orders")
        .withIndex("by_freelancer", (q) => q.eq("freelancerId", args.userId))
        .collect();

      const active = [...clientOrders, ...freelancerOrders].filter((order) =>
        (ACTIVE_ORDER_STATUSES as readonly string[]).includes(order.status)
      );

      if (active.length > 0) {
        throw new Error(
          `You have ${active.length} order(s) in progress. Complete or cancel them before deleting your account.`
        );
      }

      // Keep the financial history, but strip every piece of personal data.
      await ctx.db.patch(profile._id, {
        firstName: "Deleted",
        lastName: "User",
        bio: undefined,
        tagline: undefined,
        profilePicture: undefined,
        collegeName: undefined,
        collegeEmail: undefined,
        studentId: undefined,
        graduationYear: undefined,
        skills: [],
        portfolioItems: [],
        company: undefined,
        website: undefined,
        linkedin: undefined,
        industry: undefined,
        identity: undefined,
        bankAccountHolderName: undefined,
        bankIfsc: undefined,
        bankAccountLast4: undefined,
        bankDetailsUpdatedAt: undefined,
        razorpayAccountId: undefined,
        razorpayStakeholderId: undefined,
        razorpayProductId: undefined,
        isPayoutReady: false,
        isVerified: false,
        isPublicProfile: false,
        deletedAt: Date.now(),
      });

      const notifications = await ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", args.userId))
        .collect();
      for (const notification of notifications) {
        await ctx.db.delete(notification._id);
      }
    }

    await deleteAuthRecords(ctx, args.userId);

    // Free the email address so the person can register again if they want.
    await ctx.db.patch(args.userId, {
      email: `deleted+${args.userId}@collegegig.in`,
      name: "Deleted User",
      image: undefined,
    });

    await ctx.db.insert("activityLogs", {
      action: "Account Deleted",
      details: `Account ${args.userId} deleted and personal data anonymized.`,
      userId: args.userId,
      timestamp: Date.now(),
    });

    return null;
  },
});

export const deleteAccount = action({
  args: {
    confirmation: v.string(),
    password: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("You must be signed in to delete your account.");

    if (args.confirmation.trim().toUpperCase() !== "DELETE") {
      throw new Error('Type DELETE to confirm account deletion.');
    }

    const account = await ctx.runQuery(internal.accounts.getPasswordAccount, {
      userId,
    });

    if (account) {
      if (!args.password) {
        throw new Error("Enter your password to confirm deletion.");
      }
      try {
        await retrieveAccount(ctx, {
          provider: "password",
          account: { id: account.accountId, secret: args.password },
        });
      } catch {
        throw new Error("Incorrect password.");
      }
    }

    await ctx.runMutation(internal.accounts.performAccountDeletion, { userId });
    return null;
  },
});

export const logAccountEvent = internalMutation({
  args: {
    userId: v.id("users"),
    action: v.string(),
    details: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.insert("activityLogs", {
      action: args.action,
      details: args.details,
      userId: args.userId,
      timestamp: Date.now(),
    });
    return null;
  },
});

// ─── Data export (DPDP / GDPR right of access) ───────────────────────────────

/**
 * Collects every row belonging to a user. Chat messages stay encrypted here;
 * the Node action in `dataExport.ts` decrypts them for the download.
 */
export const collectExportData = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user) throw new Error("User not found.");

    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();

    const gigs = await ctx.db
      .query("gigs")
      .withIndex("by_freelancer", (q) => q.eq("freelancerId", args.userId))
      .collect();

    const projects = await ctx.db
      .query("projectRequests")
      .withIndex("by_client", (q) => q.eq("clientId", args.userId))
      .collect();

    const proposals = await ctx.db
      .query("proposals")
      .withIndex("by_freelancer", (q) => q.eq("freelancerId", args.userId))
      .collect();

    const clientOrders = await ctx.db
      .query("orders")
      .withIndex("by_client", (q) => q.eq("clientId", args.userId))
      .collect();
    const freelancerOrders = await ctx.db
      .query("orders")
      .withIndex("by_freelancer", (q) => q.eq("freelancerId", args.userId))
      .collect();
    const orderById = new Map(
      [...clientOrders, ...freelancerOrders].map((order) => [order._id, order])
    );
    const orders = [...orderById.values()];

    const payments = [];
    const disputes = [];
    for (const order of orders) {
      payments.push(
        ...(await ctx.db
          .query("payments")
          .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
          .collect())
      );
      disputes.push(
        ...(await ctx.db
          .query("disputes")
          .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
          .collect())
      );
    }

    const reviewsGiven = await ctx.db
      .query("reviews")
      .withIndex("by_reviewer", (q) => q.eq("reviewerId", args.userId))
      .collect();
    const reviewsReceived = await ctx.db
      .query("reviews")
      .withIndex("by_reviewee", (q) => q.eq("revieweeId", args.userId))
      .collect();

    const asClient = await ctx.db
      .query("conversations")
      .withIndex("by_client", (q) => q.eq("clientId", args.userId))
      .collect();
    const asFreelancer = await ctx.db
      .query("conversations")
      .withIndex("by_freelancer", (q) => q.eq("freelancerId", args.userId))
      .collect();
    const conversationById = new Map(
      [...asClient, ...asFreelancer].map((conversation) => [
        conversation._id,
        conversation,
      ])
    );

    const conversations = [];
    for (const conversation of conversationById.values()) {
      const messages = await ctx.db
        .query("messages")
        .withIndex("by_conversation", (q) =>
          q.eq("conversationId", conversation._id)
        )
        .collect();
      conversations.push({ conversation, messages });
    }

    return {
      exportedAt: new Date().toISOString(),
      account: {
        id: user._id,
        email: user.email ?? null,
        name: user.name ?? null,
        createdAt: user._creationTime,
      },
      profile,
      gigs,
      projects,
      proposals,
      orders,
      payments,
      reviews: { given: reviewsGiven, received: reviewsReceived },
      conversations,
      disputes,
    };
  },
});
