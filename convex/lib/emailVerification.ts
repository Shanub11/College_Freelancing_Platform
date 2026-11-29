import { MutationCtx, QueryCtx } from "../_generated/server";
import { Doc, Id } from "../_generated/dataModel";

type Ctx = QueryCtx | MutationCtx;

/**
 * True when the login email can be trusted.
 *
 *  - the OTP flow marked the profile verified, or
 *  - the account signs in through an OAuth provider (Google has already
 *    verified the address), or
 *  - Convex Auth recorded an email verification on the user document.
 *
 * Used by the first-transaction gates in `projects.ts`; without the OAuth case
 * every Google sign-up would be told to verify an address Google already
 * verified.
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
  return user?.emailVerificationTime !== undefined;
}
