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
import { internal } from "./_generated/api";
import { getResetTokenState } from "./lib/resetToken";
import { validatePasswordStrength } from "./lib/passwordPolicy";
import {
  APP_URL,
  emailShell,
  escapeHtml,
  generateOtp,
  sendTransactionalEmail,
} from "./lib/brevo";
import { Doc, Id } from "./_generated/dataModel";
import { enforceRateLimit, throttleKeyForEmail } from "./rateLimiter";
import { isEmailVerified } from "./lib/emailVerification";
import {
  hashOtp,
  MAX_OTP_ATTEMPTS,
  otpMatches,
  otpVerifyResultValidator,
} from "./lib/otp";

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

// ─── Password reset tokens ───────────────────────────────────────────────────

/** Looks up an auth user by login email. Used only by the reset request action. */
export const findUserByEmail = internalQuery({
  args: { email: v.string() },
  returns: v.union(
    v.null(),
    v.object({
      userId: v.id("users"),
      email: v.string(),
      name: v.union(v.null(), v.string()),
    })
  ),
  handler: async (ctx, { email }) => {
    // Emails are stored exactly as the person typed them at sign-up (Convex
    // Auth does not normalise case), so try the address as entered and then its
    // lowercase form before concluding the account does not exist.
    const candidates = email === email.toLowerCase() ? [email] : [email, email.toLowerCase()];
    for (const candidate of candidates) {
      const user = await ctx.db
        .query("users")
        .withIndex("email", (q) => q.eq("email", candidate))
        .first();
      if (user?.email) {
        return { userId: user._id, email: user.email, name: user.name ?? null };
      }
    }
    return null;
  },
});

/**
 * Stores a fresh reset token. Only the hash is persisted; the raw token lives in
 * the emailed link. Older links are deleted so only the latest one works, and
 * repeated requests are throttled to keep a known address from being flooded.
 */
export const createPasswordResetToken = internalMutation({
  args: {
    userId: v.id("users"),
    tokenHash: v.string(),
    expiresAt: v.number(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    const hourAgo = now - 60 * 60 * 1000;
    const dayAgo = now - 24 * 60 * 60 * 1000;

    const existing = await ctx.db
      .query("passwordResetTokens")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();

    let recentRequests = 0;
    const supersede: Id<"passwordResetTokens">[] = [];
    for (const record of existing) {
      if (record.expiresAt <= now || record.createdAt < dayAgo) {
        await ctx.db.delete(record._id);
        continue;
      }
      if (record.createdAt >= hourAgo) recentRequests += 1;
      // Only the newest link may work: older, still-valid links are marked used
      // (not deleted) so the row still counts toward the throttle.
      if (record.usedAt === undefined) supersede.push(record._id);
    }

    if (recentRequests >= 3) {
      throw new Error("Too many password reset requests. Please try again in an hour.");
    }

    // Invalidate the previous links only once this request is allowed to send
    // a new one, so a throttled request cannot quietly kill the live link.
    for (const id of supersede) {
      await ctx.db.patch(id, { usedAt: now });
    }

    await ctx.db.insert("passwordResetTokens", {
      userId: args.userId,
      tokenHash: args.tokenHash,
      createdAt: now,
      expiresAt: args.expiresAt,
    });
    return null;
  },
});

/**
 * Marks every outstanding reset link for the user as used. Called after a
 * password change, because a link emailed before the change must not be able
 * to override the new credential.
 */
export const invalidatePasswordResetTokens = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    const tokens = await ctx.db
      .query("passwordResetTokens")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();
    for (const token of tokens) {
      if (token.usedAt === undefined) {
        await ctx.db.patch(token._id, { usedAt: now });
      }
    }
    return null;
  },
});

/**
 * Validates a reset token and marks it used in the same transaction, so two
 * concurrent submissions of the same link cannot both change the password.
 */
export const consumePasswordResetToken = internalMutation({
  args: { tokenHash: v.string() },
  returns: v.object({ userId: v.id("users") }),
  handler: async (ctx, { tokenHash }) => {
    const record = await ctx.db
      .query("passwordResetTokens")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .first();

    if (!record) {
      throw new Error("This reset link is invalid or has already been used. Request a new one.");
    }

    const state = getResetTokenState(record);
    if (state === "used") {
      throw new Error("This reset link has already been used. Request a new one.");
    }
    if (state === "expired") {
      throw new Error("This reset link has expired. Request a new one.");
    }

    await ctx.db.patch(record._id, { usedAt: Date.now() });
    return { userId: record.userId };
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

    // Links emailed before this change must no longer be able to reset it.
    await ctx.runMutation(internal.accounts.invalidatePasswordResetTokens, {
      userId,
    });
    // A credential change also retires any outstanding verification link.
    await ctx.runMutation(internal.emailVerification.invalidateEmailVerificationTokens, {
      userId,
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

    // Security signal: tell the account owner even when they made the change,
    // so a change made with a stolen session cannot go unnoticed.
    const contact = await ctx.runQuery(internal.accounts.getUserContact, { userId });
    if (contact) {
      await ctx.scheduler.runAfter(0, internal.email.sendPasswordChangedEmail, {
        toEmail: contact.email,
        toName: contact.name ?? contact.email,
        method: "change",
        changedAt: Date.now(),
      });
    }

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
  args: {
    newEmail: v.string(),
    password: v.optional(v.string()),
    confirmEmail: v.optional(v.string()),
  },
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

    // A live session is not enough to move the account's login address: a
    // stolen session would otherwise be able to redirect the account and then
    // use password reset. Password accounts re-enter their password; accounts
    // with no password (Google-only) type their current email instead, the
    // same factor account deletion uses. Neither path can be satisfied by the
    // session alone.
    const passwordAccount = await ctx.runQuery(
      internal.accounts.getPasswordAccount,
      { userId }
    );
    if (passwordAccount) {
      if (!args.password) {
        throw new Error("Enter your current password to change your email.");
      }
      try {
        await retrieveAccount(ctx, {
          provider: "password",
          account: { id: passwordAccount.accountId, secret: args.password },
        });
      } catch {
        throw new Error("Current password is incorrect.");
      }
    } else if (
      (args.confirmEmail ?? "").trim().toLowerCase() !==
      currentEmail.trim().toLowerCase()
    ) {
      throw new Error("Type your current account email to change it.");
    }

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

/** Email + display name for security notifications. */
export const getUserContact = internalQuery({
  args: { userId: v.id("users") },
  returns: v.union(
    v.null(),
    v.object({ email: v.string(), name: v.union(v.null(), v.string()) })
  ),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user?.email) return null;
    return { email: user.email, name: user.name ?? null };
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
      email: args.email.trim().toLowerCase(),
      // Only the digest is persisted; the plaintext code lives in the email.
      otp: await hashOtp(args.otp),
      expiresAt: args.expiresAt,
      verified: false,
      userId: args.userId,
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
  returns: otpVerifyResultValidator,
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("You must be signed in to change your email.");

    const newEmail = args.newEmail.trim().toLowerCase();
    if (!EMAIL_RE.test(newEmail)) throw new Error("Enter a valid email address.");

    const record = await ctx.db
      .query("emailVerifications")
      .withIndex("by_email", (q) => q.eq("email", newEmail))
      .first();

    // Rows owned by another user or legacy rows without userId are treated as
    // no code, so the user requests a new one.
    if (!record || record.userId !== userId) {
      throw new Error("No confirmation code was requested for this email.");
    }
    if (Date.now() > record.expiresAt) {
      await ctx.db.delete(record._id);
      throw new Error("The confirmation code has expired. Request a new one.");
    }
    if (!(await otpMatches(record.otp, args.otp))) {
      const attempts = (record.attempts ?? 0) + 1;
      if (attempts >= MAX_OTP_ATTEMPTS) {
        await ctx.db.delete(record._id);
        return {
          success: false,
          error: "Too many incorrect confirmation codes. Please request a new one.",
        };
      }
      await ctx.db.patch(record._id, { attempts });
      return { success: false, error: "Invalid confirmation code." };
    }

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

    // The OTP just proved control of the new inbox, so the address is verified
    // and any signup verification link is stale.
    await ctx.db.patch(userId, { email: newEmail, emailVerificationTime: Date.now() });

    const staleVerificationTokens = await ctx.db
      .query("emailVerificationTokens")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const token of staleVerificationTokens) {
      if (token.usedAt === undefined) {
        await ctx.db.patch(token._id, { usedAt: Date.now() });
      }
    }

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

    // Notify both addresses: the old one so a hijack is visible, and the new
    // one so its owner knows it was attached to an account.
    if (previousEmail) {
      await ctx.scheduler.runAfter(0, internal.email.sendEmailChangedEmail, {
        toEmail: previousEmail,
        newEmail,
      });
    }
    await ctx.scheduler.runAfter(0, internal.email.sendEmailAddedEmail, {
      toEmail: newEmail,
      previousEmail: previousEmail ?? undefined,
    });

    return { success: true };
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
    // Verification codes reference the account id; delete them before the
    // account so nothing is left pointing at a removed row.
    const codes = await ctx.db
      .query("authVerificationCodes")
      .withIndex("accountId", (q) => q.eq("accountId", account._id))
      .collect();
    for (const code of codes) {
      await ctx.db.delete(code._id);
    }
    await ctx.db.delete(account._id);
  }
}

export const performAccountDeletion = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const { userId } = args;
    const profile = await getProfileForUser(ctx, userId);
    const user = await ctx.db.get(userId);

    if (profile) {
      const clientOrders = await ctx.db
        .query("orders")
        .withIndex("by_client", (q) => q.eq("clientId", userId))
        .collect();
      const freelancerOrders = await ctx.db
        .query("orders")
        .withIndex("by_freelancer", (q) => q.eq("freelancerId", userId))
        .collect();

      const active = [...clientOrders, ...freelancerOrders].filter((order) =>
        (ACTIVE_ORDER_STATUSES as readonly string[]).includes(order.status)
      );

      if (active.length > 0) {
        throw new Error(
          `You have ${active.length} order(s) in progress. Complete or cancel them before deleting your account.`
        );
      }

      // Files attached to the profile (photo, student ID, portfolio images)
      // are personal data, so remove the blobs as well as the references.
      const personalFiles: Id<"_storage">[] = [];
      if (profile.profilePicture) personalFiles.push(profile.profilePicture);
      if (profile.studentId) personalFiles.push(profile.studentId);
      for (const item of profile.portfolioItems ?? []) {
        if (item.image) personalFiles.push(item.image);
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

      for (const storageId of personalFiles) {
        try {
          await ctx.storage.delete(storageId);
        } catch {
          // Already removed in a previous attempt; nothing to do.
        }
      }
    }

    // Preference and progression rows have no financial value and all index on
    // the user, so they are removed rather than anonymized.
    const notifications = await ctx.db
      .query("notifications")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const row of notifications) await ctx.db.delete(row._id);

    const emailTokens = await ctx.db
      .query("emailVerificationTokens")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const row of emailTokens) await ctx.db.delete(row._id);

    const xpEvents = await ctx.db
      .query("xpEvents")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const row of xpEvents) await ctx.db.delete(row._id);

    const badges = await ctx.db
      .query("badges")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const row of badges) await ctx.db.delete(row._id);

    const skillProfiles = await ctx.db
      .query("skillProfiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const row of skillProfiles) await ctx.db.delete(row._id);

    const rateLimits = await ctx.db
      .query("rateLimits")
      .withIndex("by_user_and_action", (q) => q.eq("userId", userId))
      .collect();
    for (const row of rateLimits) await ctx.db.delete(row._id);

    const resetTokens = await ctx.db
      .query("passwordResetTokens")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const row of resetTokens) await ctx.db.delete(row._id);

    // Verification requests contain student/government ID scans.
    const verificationRequests = await ctx.db
      .query("verificationRequests")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    for (const request of verificationRequests) {
      for (const storageId of [request.studentId, request.govtId]) {
        if (!storageId) continue;
        try {
          await ctx.storage.delete(storageId);
        } catch {
          // Already removed.
        }
      }
      await ctx.db.delete(request._id);
    }

    // ── Chat transcripts ─────────────────────────────────────────────────
    // The deleted account's own messages and their attachments are erased.
    // The other party's messages are kept: they are that person's data and may
    // still be needed for an open order or dispute. The conversation's
    // `lastMessage` column holds message text (encrypted by `chat.sendMessage`),
    // so it is cleared whenever the account was a participant.
    const asClientConversations = await ctx.db
      .query("conversations")
      .withIndex("by_client", (q) => q.eq("clientId", userId))
      .collect();
    const asFreelancerConversations = await ctx.db
      .query("conversations")
      .withIndex("by_freelancer", (q) => q.eq("freelancerId", userId))
      .collect();
    const conversationById = new Map(
      [...asClientConversations, ...asFreelancerConversations].map((conversation) => [
        conversation._id,
        conversation,
      ])
    );

    for (const conversation of conversationById.values()) {
      const messages = await ctx.db
        .query("messages")
        .withIndex("by_conversation", (q) =>
          q.eq("conversationId", conversation._id)
        )
        .collect();

      for (const message of messages) {
        if (message.senderId !== userId) continue;
        if (message.attachment) {
          try {
            await ctx.storage.delete(message.attachment);
          } catch {
            // Already removed.
          }
        }
        await ctx.db.delete(message._id);
      }

      if (conversation.lastMessage !== undefined) {
        await ctx.db.patch(conversation._id, { lastMessage: undefined });
      }
    }

    // Proposal attachments belong to the person who sent them.
    const ownProposals = await ctx.db
      .query("proposals")
      .withIndex("by_freelancer", (q) => q.eq("freelancerId", userId))
      .collect();
    for (const proposal of ownProposals) {
      for (const storageId of proposal.attachments ?? []) {
        try {
          await ctx.storage.delete(storageId);
        } catch {
          // Already removed.
        }
      }
      if (proposal.attachments && proposal.attachments.length > 0) {
        await ctx.db.patch(proposal._id, { attachments: [] });
      }
    }

    // OTP and support rows are keyed by email / message, not user id. OTP
    // rows are stored trimmed and lowercase, so look up the normalised form.
    const email = user?.email?.trim().toLowerCase();
    if (email) {
      const otps = await ctx.db
        .query("emailVerifications")
        .withIndex("by_email", (q) => q.eq("email", email))
        .collect();
      for (const row of otps) await ctx.db.delete(row._id);

      // Abuse-throttle rows are keyed by a hash of this address.
      const emailKey = throttleKeyForEmail(email);
      for (const scope of ["contact_form_email", "password_reset_email"]) {
        const rows = await ctx.db
          .query("abuseThrottles")
          .withIndex("by_scope_and_key", (q) =>
            q.eq("scope", scope).eq("key", emailKey)
          )
          .collect();
        for (const row of rows) await ctx.db.delete(row._id);
      }
    }

    const contactMessages = await ctx.db
      .query("contactMessages")
      .withIndex("by_userId", (q) => q.eq("userId", userId))
      .collect();
    for (const message of contactMessages) {
      await ctx.db.patch(message._id, {
        name: "Deleted User",
        email: `deleted+${userId}@collegegig.in`,
      });
    }

    // Take the user's marketplace listings out of circulation without deleting
    // rows that orders, reviews and progression queries still point at.
    const gigs = await ctx.db
      .query("gigs")
      .withIndex("by_freelancer", (q) => q.eq("freelancerId", userId))
      .collect();
    for (const gig of gigs) {
      // Gig images are personal uploads, not part of the order record.
      for (const storageId of gig.images ?? []) {
        try {
          await ctx.storage.delete(storageId);
        } catch {
          // Already removed.
        }
      }
      await ctx.db.patch(gig._id, { isActive: false, images: [] });
    }

    const projects = await ctx.db
      .query("projectRequests")
      .withIndex("by_client", (q) => q.eq("clientId", userId))
      .collect();
    for (const project of projects) {
      // Brief attachments can include unpaid work samples sent by the client.
      for (const storageId of project.attachments ?? []) {
        try {
          await ctx.storage.delete(storageId);
        } catch {
          // Already removed.
        }
      }
      const patch: Partial<Doc<"projectRequests">> = {};
      if (project.attachments && project.attachments.length > 0) {
        patch.attachments = [];
      }
      if (project.status === "open" || project.status === "in_progress") {
        patch.status = "cancelled";
      }
      if (Object.keys(patch).length > 0) {
        await ctx.db.patch(project._id, patch);
      }
    }

    await deleteAuthRecords(ctx, userId);

    // Free the email address so the person can register again if they want.
    await ctx.db.patch(userId, {
      email: `deleted+${userId}@collegegig.in`,
      name: "Deleted User",
      image: undefined,
    });

    await ctx.db.insert("activityLogs", {
      action: "Account Deleted",
      details: `Account ${userId} deleted: personal data anonymized, personal rows removed, sessions invalidated.`,
      userId,
      timestamp: Date.now(),
    });

    return null;
  },
});

export const deleteAccount = action({
  args: {
    confirmation: v.string(),
    password: v.optional(v.string()),
    confirmEmail: v.optional(v.string()),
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
    } else {
      // Google-only accounts have no password, so prove identity by typing the
      // account email as well as DELETE.
      const email = await ctx.runQuery(internal.accounts.getUserEmail, { userId });
      if (
        !email ||
        (args.confirmEmail ?? "").trim().toLowerCase() !== email.trim().toLowerCase()
      ) {
        throw new Error("Type your account email to confirm deletion.");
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
