import { v } from "convex/values";
import { query, mutation, internalMutation, action } from "./_generated/server";
import { internal } from "./_generated/api";
import { getAuthUserId } from "@convex-dev/auth/server";
import { Id } from "./_generated/dataModel";
import { enforceRateLimit } from "./rateLimiter";
import { escapeHtml, FROM_EMAIL, FROM_NAME } from "./lib/brevo";
import {
  hashOtp,
  MAX_OTP_ATTEMPTS,
  otpMatches,
  otpVerifyResultValidator,
} from "./lib/otp";

declare const process: any;

/** Stored codes and their owners are matched case-insensitively. */
function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export const sendOtpEmail = action({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    // An unthrottled OTP endpoint is an email-bomb / Brevo-quota vector.
    const callerId = await getAuthUserId(ctx);
    if (!callerId) throw new Error("Not authenticated");
    await ctx.runMutation(internal.rateLimiter.consumeInternal, {
      userId: callerId,
      action: "otp_send",
      maxCount: 5,
      windowMs: 60 * 60 * 1000,
      errorMessage:
        "You have requested too many verification codes. Please try again in an hour.",
    });

    const otp = Math.floor(100000 + Math.random() * 900000).toString();
    const expiresAt = Date.now() + 10 * 60 * 1000; // 10 minutes

    await ctx.runMutation(internal.verification.saveOtp, {
      email: args.email,
      otp,
      expiresAt,
      userId: callerId,
    });

    const apiKey = process.env.BREVO_API_KEY;

    if (apiKey) {
      const res = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: {
          "api-key": apiKey,
          "Content-Type": "application/json",
          "accept": "application/json"
        },
        body: JSON.stringify({
          sender: { name: FROM_NAME, email: FROM_EMAIL }, // Must be a validated sender in Brevo
          to: [{ email: args.email }],
          subject: "CollegeGig Verification OTP",
          htmlContent: `<p>Your verification code is: <strong style="font-size: 24px;">${escapeHtml(otp)}</strong></p><p>This code will expire in 10 minutes.</p>`,
        }),
      });
      if (!res.ok) {
        console.error("Brevo error", await res.text());
        throw new Error("Failed to send OTP email via Brevo.");
      }
    } else {
      console.warn(`[DEV MODE] Mock OTP for ${args.email}: ${otp}. Please set BREVO_API_KEY in your Convex dashboard to send real emails.`);
    }
  },
});

export const saveOtp = internalMutation({
  args: {
    email: v.string(),
    otp: v.string(),
    expiresAt: v.number(),
    userId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const email = normaliseEmail(args.email);
    const existing = await ctx.db
      .query("emailVerifications")
      .withIndex("by_email", (q) => q.eq("email", email))
      .collect();
    for (const record of existing) {
      await ctx.db.delete(record._id);
    }
    await ctx.db.insert("emailVerifications", {
      email,
      // Only the digest is persisted; the plaintext code lives in the email.
      otp: await hashOtp(args.otp),
      expiresAt: args.expiresAt,
      verified: false,
      userId: args.userId,
    });

    return null;
  },
});

export const verifyOtp = mutation({
  args: { email: v.string(), otp: v.string() },
  returns: otpVerifyResultValidator,
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "otp_verify",
      5,
      15 * 60 * 1000,
      "Too many OTP attempts. Please request a new code later."
    );

    const record = await ctx.db
      .query("emailVerifications")
      .withIndex("by_email", (q) => q.eq("email", normaliseEmail(args.email)))
      .first();

    // Missing rows, rows owned by another user, and legacy rows with no
    // userId all act like no code was requested so the user asks for a new one.
    if (!record || record.userId !== userId) {
      throw new Error("No OTP requested for this email.");
    }
    if (Date.now() > record.expiresAt) throw new Error("OTP has expired.");
    if (!(await otpMatches(record.otp, args.otp))) {
      const attempts = (record.attempts ?? 0) + 1;
      if (attempts >= MAX_OTP_ATTEMPTS) {
        await ctx.db.delete(record._id);
        return {
          success: false,
          error: "Too many incorrect OTP attempts. Please request a new code.",
        };
      }
      await ctx.db.patch(record._id, { attempts });
      return { success: false, error: "Invalid OTP." };
    }

    // Mark email as verified and burn the digest: the row itself has to stay
    // until `submitForVerification` reads the `verified` flag, but the code can
    // never be presented again because there is nothing left to match.
    await ctx.db.patch(record._id, { verified: true, otp: "" });
    return { success: true };
  },
});

// ─── Client Email Verification ───────────────────────────────────────
//
// Clients sign up with any email and get full order-placing privileges with zero
// verification. This is exploitable (fake emails, spam orders) and means
// transactional emails go to unconfirmed addresses.
//
// Flow:
//   1. Client clicks "Verify Email" in their dashboard.
//   2. Frontend calls api.verification.sendOtpEmail({ email: user.email }).
//      (Reuses the same Brevo OTP action used for freelancer college email.)
//   3. Client enters the 6-digit code.
//   4. Frontend calls api.verification.verifyClientEmail({ email, otp }).
//   5. On success, profile.emailVerified and users.emailVerificationTime are set.
//   6. createDirectOrder checks emailVerified before allowing an order.

export const verifyClientEmail = mutation({
  args: { email: v.string(), otp: v.string() },
  returns: otpVerifyResultValidator,
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // The code must be for the account's own address, not any inbox the caller
    // can read. Comparison is case-insensitive.
    const user = await ctx.db.get(userId);
    const accountEmail = user?.email ? normaliseEmail(user.email) : "";
    if (!accountEmail || normaliseEmail(args.email) !== accountEmail) {
      throw new Error("This code was sent to a different email address.");
    }

    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "otp_verify",
      5,
      15 * 60 * 1000,
      "Too many OTP attempts. Please request a new code later."
    );

    const record = await ctx.db
      .query("emailVerifications")
      .withIndex("by_email", (q) => q.eq("email", normaliseEmail(args.email)))
      .first();

    // Rows owned by another user or legacy rows without userId are treated as
    // not verified, so the user requests a new code.
    if (!record || record.userId !== userId) {
      throw new Error("No OTP requested for this email.");
    }
    if (Date.now() > record.expiresAt) {
      throw new Error("OTP has expired. Please request a new one.");
    }
    if (!(await otpMatches(record.otp, args.otp))) {
      const attempts = (record.attempts ?? 0) + 1;
      if (attempts >= MAX_OTP_ATTEMPTS) {
        await ctx.db.delete(record._id);
        return {
          success: false,
          error: "Too many incorrect OTP attempts. Please request a new code.",
        };
      }
      await ctx.db.patch(record._id, { attempts });
      return { success: false, error: "Invalid OTP." };
    }

    // Consume the OTP record immediately — single-use.
    await ctx.db.delete(record._id);

    // Prove the address on both documents: the auth user row (used by admin
    // bootstrap) and the marketplace profile, when one exists.
    await ctx.db.patch(userId, { emailVerificationTime: Date.now() });
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (profile) {
      await ctx.db.patch(profile._id, { emailVerified: true });
    }
    return { success: true };
  },
});
