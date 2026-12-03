import { MutationCtx, QueryCtx } from "../_generated/server";
import { Id } from "../_generated/dataModel";

/**
 * Suspension enforcement for write paths.
 *
 * `profiles.getCurrentProfile` rejects suspended users for reads, but a
 * suspended account still holds a valid session: without a server-side guard
 * on the mutations themselves, it can keep posting projects, hiring, sending
 * proposals and messages via the API. Every marketplace write must call this.
 *
 * Support/account operations (disputes, contact, settings, deletion) are
 * deliberately NOT gated: a suspended person must be able to appeal and to
 * exercise their data rights.
 */
export const SUSPENDED_ACCOUNT_MESSAGE =
  "Your account has been suspended. Please contact support@collegegig.in if you believe this is a mistake.";

export async function assertNotSuspended(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">
): Promise<void> {
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();

  if (profile?.isSuspended === true) {
    throw new Error(SUSPENDED_ACCOUNT_MESSAGE);
  }
}
