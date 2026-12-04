"use node";

import { action } from "./_generated/server";
import { v } from "convex/values";
import {
  createAccount,
  invalidateSessions,
  modifyAccountCredentials,
} from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import { validatePasswordStrength } from "./lib/passwordPolicy";
import { RESET_TOKEN_TTL_MS } from "./lib/resetToken";
import { generateResetToken, hashResetToken } from "./lib/resetTokenCrypto";
import { APP_URL } from "./lib/brevo";

/**
 * Password reset by emailed link.
 *
 *   1. `requestPasswordReset({ email })` — create a random single-use token
 *      (only its SHA-256 hash is stored) and email a link to
 *      `/reset-password?token=...`.
 *   2. `resetPassword({ token, newPassword })` — verify and consume the token,
 *      set the credential with Convex Auth's own helpers, and sign out every
 *      existing session.
 *
 * The link is also the recovery path for accounts that have no password at
 * all (created with Google): following it proves control of the inbox, so a
 * password credential is attached to the *existing* user rather than refused.
 * Without that, a Google-only account whose OAuth provider is unavailable
 * would be locked out permanently.
 *
 * Unknown addresses and delivery failures return the same success result so
 * the endpoint cannot be used to enumerate accounts.
 */

export const requestPasswordReset = action({
  args: { email: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const email = args.email.trim();

    try {
      // Throttle by address before any lookup. Reset requests are a mail-bomb
      // vector: without this, a script can make the platform send unlimited
      // messages to an address that may not even be registered. The throttle
      // is keyed on a hash and the failure is swallowed below, so it cannot be
      // used to discover whether the address exists.
      await ctx.runMutation(internal.rateLimiter.consumeKeyedThrottle, {
        scope: "password_reset_email",
        keyValue: email,
        maxCount: 5,
        windowMs: 60 * 60 * 1000,
        errorMessage: "Too many password reset requests. Please try again later.",
      });

      const user = await ctx.runQuery(internal.accounts.findUserByEmail, { email });
      if (!user) return null;

      // Sent for every account, including Google-only ones: the link is what
      // lets such a user set a first password if Google sign-in is unavailable.
      const token = generateResetToken();
      await ctx.runMutation(internal.accounts.createPasswordResetToken, {
        userId: user.userId,
        tokenHash: hashResetToken(token),
        expiresAt: Date.now() + RESET_TOKEN_TTL_MS,
      });

      const resetUrl = `${APP_URL}/reset-password?token=${encodeURIComponent(token)}`;
      // Queued like every other notification: a mail outage must not fail the
      // request (the response stays neutral either way).
      await ctx.scheduler.runAfter(0, internal.email.sendPasswordResetEmail, {
        toEmail: user.email,
        toName: user.name ?? user.email,
        resetUrl,
        expiresInMinutes: Math.round(RESET_TOKEN_TTL_MS / 60_000),
      });
    } catch (err) {
      // Throttling or delivery problems must not reveal whether the address is
      // registered; log them for operators and always report success.
      console.error("[password reset] request failed:", err);
    }

    return null;
  },
});

export const resetPassword = action({
  args: { token: v.string(), newPassword: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const token = args.token.trim();
    if (!token) {
      throw new Error("This reset link is invalid. Request a new one.");
    }

    // Reject weak passwords before burning the token.
    validatePasswordStrength(args.newPassword);

    const { userId } = await ctx.runMutation(
      internal.accounts.consumePasswordResetToken,
      { tokenHash: hashResetToken(token) }
    );

    const account = await ctx.runQuery(internal.accounts.getPasswordAccount, { userId });

    if (account) {
      await modifyAccountCredentials(ctx, {
        provider: "password",
        account: { id: account.accountId, secret: args.newPassword },
      });

      // A reset means the old credential may be compromised: drop every
      // session, including this browser's (the user then signs in with the new
      // password).
      await invalidateSessions(ctx, { userId });

      // Following the link proves control of the inbox, so the address is now
      // verified and any outstanding signup link is stale.
      await ctx.runMutation(
        internal.emailVerification.markEmailVerifiedAndInvalidateTokens,
        { userId }
      );
    } else {
      // No password credential (an account created with Google). Attach one to
      // the existing user instead of refusing: the token already proved inbox
      // control, and this is the only way back in if Google sign-in is down or
      // unconfigured. `shouldLinkViaEmail` links to the user whose email is
      // verified, so mark it verified first — otherwise Convex Auth would
      // create a second user with the same address.
      const contact = await ctx.runQuery(internal.accounts.getUserContact, { userId });
      if (!contact) {
        throw new Error("This reset link is invalid. Request a new one.");
      }

      await ctx.runMutation(
        internal.emailVerification.markEmailVerifiedAndInvalidateTokens,
        { userId }
      );

      await createAccount(ctx, {
        provider: "password",
        account: { id: contact.email, secret: args.newPassword },
        profile: {
          email: contact.email,
          ...(contact.name ? { name: contact.name } : {}),
        },
        shouldLinkViaEmail: true,
      });

      await invalidateSessions(ctx, { userId });
    }

    await ctx.runMutation(internal.accounts.logAccountEvent, {
      userId,
      action: "Password Reset",
      details: "Password reset via emailed link; all sessions invalidated.",
    });

    // The reset itself proves inbox access, but the owner still needs a signal
    // in case someone else controlled that inbox or the session that started it.
    const contact = await ctx.runQuery(internal.accounts.getUserContact, { userId });
    if (contact) {
      await ctx.scheduler.runAfter(0, internal.email.sendPasswordChangedEmail, {
        toEmail: contact.email,
        toName: contact.name ?? contact.email,
        method: "reset",
        changedAt: Date.now(),
      });
    }

    return null;
  },
});
