import { v } from "convex/values";
import { mutation, internalMutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";

/**
 * Signup email verification by emailed link.
 *
 * A random token is generated in the Node action (`emailVerificationActions.ts`),
 * only its SHA-256 hash is stored here with an expiry, and redeeming it marks
 * the row used in the same transaction that marks the account verified. The
 * request/resend step always reports success and never accepts an email
 * address, so it cannot be used to discover accounts.
 */

const HOUR_MS = 60 * 60 * 1000;
const MAX_EMAILS_PER_HOUR = 3;

/** Signup links stay valid for a day; the email states the same figure. */
export const EMAIL_VERIFICATION_TTL_MS = 24 * HOUR_MS;

export const createEmailVerificationToken = internalMutation({
  args: {
    userId: v.id("users"),
    tokenHash: v.string(),
    expiresAt: v.number(),
    force: v.boolean(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const user = await ctx.db.get(args.userId);
    if (!user?.email) return false;
    if (user.emailVerificationTime !== undefined) return false;

    const now = Date.now();
    const existing = await ctx.db
      .query("emailVerificationTokens")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .collect();

    if (args.force) {
      const recent = existing.filter((row) => row.createdAt >= now - HOUR_MS).length;
      if (recent >= MAX_EMAILS_PER_HOUR) {
        throw new Error("Too many verification emails. Please try again in an hour.");
      }
    } else if (
      existing.some((row) => row.usedAt === undefined && row.expiresAt > now)
    ) {
      // The signup mail is already in flight; do not send a second one.
      return false;
    }

    // Old links stop working as soon as a new one is issued.
    for (const row of existing) {
      if (row.usedAt === undefined) {
        await ctx.db.patch(row._id, { usedAt: now });
      }
    }

    await ctx.db.insert("emailVerificationTokens", {
      userId: args.userId,
      tokenHash: args.tokenHash,
      createdAt: now,
      expiresAt: args.expiresAt,
    });
    return true;
  },
});

export const consumeEmailVerificationToken = internalMutation({
  args: { tokenHash: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const record = await ctx.db
      .query("emailVerificationTokens")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", args.tokenHash))
      .first();

    if (!record) {
      throw new Error("This verification link is invalid. Request a new one.");
    }
    if (record.usedAt !== undefined) {
      throw new Error("This verification link has already been used.");
    }
    if (record.expiresAt <= Date.now()) {
      throw new Error("This verification link has expired. Request a new one.");
    }

    const user = await ctx.db.get(record.userId);
    if (!user) {
      throw new Error("This verification link is invalid. Request a new one.");
    }
    if (user.emailVerificationTime !== undefined) {
      throw new Error("This email address is already verified.");
    }

    const now = Date.now();
    await ctx.db.patch(record._id, { usedAt: now });
    await ctx.db.patch(record.userId, { emailVerificationTime: now });

    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", record.userId))
      .unique();
    if (profile) {
      await ctx.db.patch(profile._id, { emailVerified: true });
    }
    return null;
  },
});

/** Marks every outstanding signup link stale (used). */
export const invalidateEmailVerificationTokens = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const now = Date.now();
    const tokens = await ctx.db
      .query("emailVerificationTokens")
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
 * Records the address as verified and retires outstanding links. Used after a
 * password reset or an OTP-confirmed email change, both of which prove control
 * of the inbox.
 */
export const markEmailVerifiedAndInvalidateTokens = internalMutation({
  args: { userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.patch(args.userId, { emailVerificationTime: Date.now() });

    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (profile) {
      await ctx.db.patch(profile._id, { emailVerified: true });
    }

    const now = Date.now();
    const tokens = await ctx.db
      .query("emailVerificationTokens")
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
 * Resends the verification link for the signed-in account. The response is the
 * same whether or not the address still needs verifying, and throttling is
 * swallowed, so the endpoint reveals nothing.
 */
export const requestVerificationEmail = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("You must be signed in to verify your email.");

    await ctx.scheduler.runAfter(
      0,
      internal.emailVerificationActions.sendVerificationEmailToUser,
      { userId, force: true }
    );
    return null;
  },
});
