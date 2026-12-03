"use node";

import { v } from "convex/values";
import { action, internalAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { APP_URL } from "./lib/brevo";
import { generateResetToken, hashResetToken } from "./lib/resetTokenCrypto";
import { EMAIL_VERIFICATION_TTL_MS } from "./emailVerification";

/**
 * Node half of signup email verification: mints the link token here so the
 * random bytes and SHA-256 hashing never touch the V8 runtime, stores only the
 * hash, and queues the existing Brevo mailer. The raw token exists only in the
 * email link and the user's browser.
 */

async function issueVerificationLink(
  ctx: { runQuery: any; runMutation: any; scheduler: any },
  userId: any,
  force: boolean
) {
  const contact = await ctx.runQuery(internal.accounts.getUserContact, { userId });
  if (!contact) return;

  const token = generateResetToken();
  const created = await ctx.runMutation(
    internal.emailVerification.createEmailVerificationToken,
    {
      userId,
      tokenHash: hashResetToken(token),
      expiresAt: Date.now() + EMAIL_VERIFICATION_TTL_MS,
      force,
    }
  );
  if (!created) return;

  const verifyUrl = `${APP_URL}/verify-email?token=${encodeURIComponent(token)}`;
  await ctx.scheduler.runAfter(0, internal.email.sendEmailVerificationEmail, {
    toEmail: contact.email,
    toName: contact.name ?? contact.email,
    verifyUrl,
    expiresInHours: Math.round(EMAIL_VERIFICATION_TTL_MS / (60 * 60 * 1000)),
  });
}

/** Fired by the Convex Auth signup callback; Google sign-ups need no link. */
export const sendSignupVerification = internalAction({
  args: { userId: v.id("users"), providerType: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    if (args.providerType !== "credentials") return null;
    try {
      await issueVerificationLink(ctx, args.userId, false);
    } catch (err) {
      // Signup must not fail because mail could not be queued; the user can
      // resend from Settings.
      console.error("[email verification] signup mail failed:", err);
    }
    return null;
  },
});

/** Resend from Settings. Throttling is silent so responses stay neutral. */
export const sendVerificationEmailToUser = internalAction({
  args: { userId: v.id("users"), force: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    try {
      await issueVerificationLink(ctx, args.userId, args.force);
    } catch (err) {
      console.error("[email verification] resend failed:", err);
    }
    return null;
  },
});

/** Public completion step for `/verify-email?token=...`. */
export const verifyEmailToken = action({
  args: { token: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const token = args.token.trim();
    if (!token) {
      throw new Error("This verification link is invalid. Request a new one.");
    }
    await ctx.runMutation(internal.emailVerification.consumeEmailVerificationToken, {
      tokenHash: hashResetToken(token),
    });
    return null;
  },
});
