import { MutationCtx } from "./_generated/server";
import { Id } from "./_generated/dataModel";
import { internalMutation } from "./_generated/server";
import { v } from "convex/values";
import { isWithinWindow, remainingAttempts } from "./lib/rateWindow";

/**
 * One-way digest for throttle subjects (emails). Deliberately not a password
 * hash: this only needs to be stable and non-reversible enough that the
 * throttle table does not become a second copy of the account email list.
 * FNV-1a with two independent seeds, 64 bits total.
 */
function digest(value: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 16777619);
    h2 = Math.imul(h2 ^ code, 2246822519);
  }
  return `${(h1 >>> 0).toString(16).padStart(8, "0")}${(h2 >>> 0)
    .toString(16)
    .padStart(8, "0")}`;
}

/** Hashed throttle key for an email address. */
export function throttleKeyForEmail(email: string): string {
  return digest(email.trim().toLowerCase());
}

const THROTTLE_RETENTION_MS = 24 * 60 * 60 * 1000;

/**
 * Rate limit for callers that have no user row (public contact form, password
 * reset by email). Uses `abuseThrottles`, keyed by a hash, so an anonymous
 * attacker cannot bypass the per-account limiter by signing out.
 */
export async function enforceKeyedRateLimit(
  ctx: MutationCtx,
  scope: string,
  keyValue: string,
  maxCount: number,
  windowMs: number,
  errorMessage: string
): Promise<void> {
  const now = Date.now();
  const key =
    scope === "contact_form_email" || scope === "password_reset_email"
      ? throttleKeyForEmail(keyValue)
      : digest(keyValue);

  const tokens = await ctx.db
    .query("abuseThrottles")
    .withIndex("by_scope_and_key", (q) => q.eq("scope", scope).eq("key", key))
    .collect();

  let activeCount = 0;
  for (const token of tokens) {
    if (now - token.timestamp > THROTTLE_RETENTION_MS) {
      await ctx.db.delete(token._id);
    } else if (isWithinWindow(token.timestamp, now, windowMs)) {
      activeCount++;
    }
  }

  if (remainingAttempts(activeCount, maxCount) === 0) {
    throw new Error(errorMessage);
  }

  await ctx.db.insert("abuseThrottles", {
    scope,
    key,
    timestamp: now,
  });
}

/**
 * Enforces a rate limit for a specific action by a specific user.
 *
 * Uses a dedicated `rateLimits` table instead of `activityLogs` so that:
 * 1. Admin activity logs are not polluted with rate limit records.
 * 2. Rate limit lookups only scan the small rateLimits table.
 * 3. Old tokens outside the time window are cleaned up automatically.
 *
 * HOW IT WORKS:
 * - Deletes all expired tokens for this user+action (cleanup).
 * - Counts remaining tokens within the current window.
 * - If count >= maxCount, throws errorMessage
 * - Otherwise inserts a new log entry to count this attempt
 *
 * This runs inside a Convex mutation which is serialized per-document,
 * making it safe from race conditions for the same user+action pair.
 *
 * @param ctx        - Convex MutationCtx
 * @param userId     - The user being rate limited
 * @param action     - Short identifier e.g. "message_send", "gig_create"
 * @param maxCount   - Max allowed calls within windowMs
 * @param windowMs   - Time window in milliseconds
 * @param errorMessage - Error thrown when limit is exceeded
 */
export async function enforceRateLimit(
  ctx: MutationCtx,
  userId: Id<"users">,
  action: string,
  maxCount: number,
  windowMs: number,
  errorMessage: string
): Promise<void> {
  const now = Date.now();

  // One scan of this user+action bucket: expired tokens are removed as we go,
  // so the table only ever holds the current window.
  const tokens = await ctx.db
    .query("rateLimits")
    .withIndex("by_user_and_action", (q) =>
      q.eq("userId", userId).eq("action", action)
    )
    .collect();

  let activeCount = 0;
  for (const token of tokens) {
    if (isWithinWindow(token.timestamp, now, windowMs)) {
      activeCount++;
    } else {
      await ctx.db.delete(token._id);
    }
  }

  if (remainingAttempts(activeCount, maxCount) === 0) {
    throw new Error(errorMessage);
  }

  await ctx.db.insert("rateLimits", {
    userId,
    action,
    timestamp: now,
  });
}

/**
 * Internal mutation wrapper for keyed throttling from actions (actions cannot
 * write to the database directly). The identifying value is hashed inside this
 * mutation; callers pass it but it is never persisted in the clear.
 */
export const consumeKeyedThrottle = internalMutation({
  args: {
    scope: v.string(),
    keyValue: v.string(),
    maxCount: v.number(),
    windowMs: v.number(),
    errorMessage: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await enforceKeyedRateLimit(
      ctx,
      args.scope,
      args.keyValue,
      args.maxCount,
      args.windowMs,
      args.errorMessage
    );
    return null;
  },
});

/**
 * Internal mutation wrapper for rate limiting from actions (actions cannot
 * write to the database directly). Used by OTP sending, for example.
 */
export const consumeInternal = internalMutation({
  args: {
    userId: v.id("users"),
    action: v.string(),
    maxCount: v.number(),
    windowMs: v.number(),
    errorMessage: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await enforceRateLimit(
      ctx,
      args.userId,
      args.action,
      args.maxCount,
      args.windowMs,
      args.errorMessage
    );
    return null;
  },
});

/**
 * Returns how many rate limit tokens a user has consumed for an action
 * within the current window. Useful for showing "X of Y attempts used".
 * Call from a query (read-only). Does NOT clean up expired tokens.
 */
export async function getRateLimitCount(
  ctx: { db: MutationCtx["db"] },
  userId: Id<"users">,
  action: string,
  windowMs: number
): Promise<number> {
  const windowStart = Date.now() - windowMs;

  const activeTokens = await ctx.db
    .query("rateLimits")
    .withIndex("by_user_and_action", (q) =>
      q.eq("userId", userId).eq("action", action)
    )
    .filter((q) => q.gte(q.field("timestamp"), windowStart))
    .collect();

  return activeTokens.length;
}