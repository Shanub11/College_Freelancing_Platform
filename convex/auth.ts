import { convexAuth, getAuthUserId } from "@convex-dev/auth/server";
import { Password } from "@convex-dev/auth/providers/Password";
import { validatePasswordStrength } from "./lib/passwordPolicy";
import Google from "@auth/core/providers/google";
import { query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";

// Supported auth providers:
//   1. Password — email + password (existing accounts)
//   2. Google — OAuth 2.0 (Sign in with Google)
//
// Anonymous auth is intentionally disabled for production.
// To enable Google OAuth set these in Convex Dashboard → Settings → Environment Variables.
// The names are fixed by @auth/core, which reads `AUTH_${ID}_ID` and
// `AUTH_${ID}_SECRET` (see @auth/core/lib/utils/env.js):
//   AUTH_GOOGLE_ID     — from Google Cloud Console
//   AUTH_GOOGLE_SECRET — from Google Cloud Console
//
// Earlier deployments of this project stored the client ID as
// AUTH_GOOGLE_CLIENT_ID, so either name is accepted below; the secret has only
// ever had the standard name and is still read from the environment by
// @auth/core itself.
//
// Callback URL to whitelist in Google Cloud Console:
//   https://<your-convex-site-url>/api/auth/callback/google
const googleClientId =
  process.env["AUTH_GOOGLE_ID"]?.trim() ||
  process.env["AUTH_GOOGLE_CLIENT_ID"]?.trim() ||
  undefined;
export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [
    Password({
      // One policy for the backend and the frontend (src/lib import share).
      // "Forgot password" uses our own hashed, single-use emailed link in
      // convex/password.ts instead of Convex Auth's code flow.
      validatePasswordRequirements: validatePasswordStrength,
    }),
    // Passing an explicit client ID only when one is configured keeps
    // @auth/core's own env lookup (and its clientSecret handling) untouched:
    // its provider merge skips undefined values.
    Google({ clientId: googleClientId }),
  ],
  callbacks: {
    /**
     * Password sign-ups get their verification link immediately; Google
     * sign-ups arrive with an address Google has already verified.
     */
    async afterUserCreatedOrUpdated(ctx, args) {
      if (args.existingUserId !== null) return;
      if (args.provider.type !== "credentials") return;
      await ctx.scheduler.runAfter(
        0,
        internal.emailVerificationActions.sendSignupVerification,
        { userId: args.userId, providerType: args.provider.type }
      );
    },
  },
});

export const loggedInUser = query({
  args: {},
  returns: v.union(
    v.null(),
    v.object({
      _id: v.id("users"),
      _creationTime: v.number(),
      email: v.optional(v.string()),
      emailVerificationTime: v.optional(v.number()),
      name: v.optional(v.string()),
      image: v.optional(v.string()),
      phone: v.optional(v.string()),
      phoneVerificationTime: v.optional(v.number()),
      isAnonymous: v.optional(v.boolean()),
    })
  ),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return null;
    }
    const user = await ctx.db.get(userId);
    if (!user) {
      return null;
    }
    return user;
  },
});
