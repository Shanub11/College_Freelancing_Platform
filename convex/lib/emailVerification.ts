import { MutationCtx, QueryCtx } from "../_generated/server";
import { Doc, Id } from "../_generated/dataModel";

type Ctx = QueryCtx | MutationCtx;

/**
 * True when the login email can be trusted.
 *
 * Verified when:
 *  - the profile is explicitly verified (verification link or email OTP), or
 *  - Convex Auth recorded a verification on the user document, or
 *  - the account signs in through Google/OAuth, which verified the address.
 *
 * Accounts created before link verification existed have never had a row in
 * `emailVerificationTokens`; they are treated as verified so the rollout does
 * not lock out existing users — even if an older flow left
 * `profile.emailVerified` as false. Any account that has a verification row
 * (a new password sign-up) must complete verification, even if its link has
 * expired; the row is the durable marker that the account entered the flow.
 */
export async function isEmailVerified(
  ctx: Ctx,
  userId: Id<"users">,
  profile: Doc<"profiles"> | null
): Promise<boolean> {
  if (profile?.emailVerified === true) return true;

  const accounts = await ctx.db
    .query("authAccounts")
    .withIndex("userIdAndProvider", (q) => q.eq("userId", userId))
    .collect();
  if (accounts.some((account) => account.provider !== "password")) return true;

  const user = await ctx.db.get(userId);
  if (user?.emailVerificationTime !== undefined) return true;

  const token = await ctx.db
    .query("emailVerificationTokens")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .first();
  return token === null;
}
