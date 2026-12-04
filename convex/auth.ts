import { convexAuth, getAuthUserId } from "@convex-dev/auth/server";
import { Password } from "@convex-dev/auth/providers/Password";
import { validatePasswordStrength } from "./lib/passwordPolicy";
import { googleClientId } from "./lib/googleClientId";
import { googleOAuthEnabled } from "./lib/googleOAuth";
import Google from "@auth/core/providers/google";
import { query } from "./_generated/server";
import { v } from "convex/values";
import { internal } from "./_generated/api";

// Supported auth providers:
//   1. Password — email + password (existing accounts)
//   2. Google — OAuth 2.0 (Sign in with Google)
//
// Anonymous auth is intentionally disabled for production.
// To enable Google OAuth set these in Convex Dashboard → Settings → Environment Variables:
//   AUTH_GOOGLE_ID     — the client ID (standard name; prefer this one)
//   AUTH_GOOGLE_SECRET — the client secret (`@auth/core` reads it via
//                        `AUTH_${ID}_SECRET` and it is left to the environment)
// `AUTH_GOOGLE_CLIENT_ID` is a legacy alias that only fills in when
// AUTH_GOOGLE_ID is empty; see ./lib/googleClientId for the precedence.
//
// Callback URL to whitelist in Google Cloud Console:
//   https://<your-convex-site-url>/api/auth/callback/google
// `any[]` because the array holds both a credentials provider and an OAuth
// provider, which have different config shapes (same pattern as auth.config).
const providers: any[] = [
  Password({
    // One policy for the backend and the frontend (src/lib import share).
    // "Forgot password" uses our own hashed, single-use emailed link in
    // convex/password.ts instead of Convex Auth's code flow.
    validatePasswordRequirements: validatePasswordStrength,
  }),
];

// Register Google only when it can complete: a placeholder client ID or a
// missing client secret would leave users on Google's "invalid_client" page.
// `convex/authProviders.ts` tells the sign-in form about the same decision.
if (googleOAuthEnabled) {
  providers.push(Google({ clientId: googleClientId }));
}

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers,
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
