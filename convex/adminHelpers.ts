import { v } from "convex/values";
import { internalQuery, MutationCtx, QueryCtx } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { Id } from "./_generated/dataModel";
import { isBootstrapAdminEmail } from "./lib/adminBootstrap";

/**
 * Single admin check for the whole backend.
 *
 * `profiles.isAdmin` is the persisted flag; `ADMIN_EMAILS` bootstraps the first
 * admin (and always wins, so a locked-out admin can still recover access).
 */
async function isAdminForUser(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">
): Promise<boolean> {
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();

  if (profile?.isAdmin === true) return true;

  const user = await ctx.db.get(userId);
  return isBootstrapAdminEmail(user?.email);
}

export const checkIsAdminById = internalQuery({
  args: {
    userId: v.id("users"),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    return isAdminForUser(ctx, args.userId);
  },
});

/**
 * Throws unless the caller is signed in as an admin, and returns their id so the
 * caller can record it in the activity log.
 */
export async function requireAdmin(
  ctx: QueryCtx | MutationCtx
): Promise<Id<"users">> {
  const userId = await getAuthUserId(ctx);
  if (!userId) throw new Error("You must be signed in.");
  if (!(await isAdminForUser(ctx, userId))) {
    throw new Error("Access denied: admin privileges required.");
  }
  return userId;
}