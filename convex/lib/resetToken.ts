/**
 * Password reset token lifecycle.
 *
 * A reset link is a random token whose SHA-256 hash is stored in
 * `passwordResetTokens`. This module holds the runtime-agnostic rules (lifetime
 * and single-use state) so both the V8 mutations that persist tokens and the
 * Node action that verifies them share one implementation, and so the rules can
 * be unit tested without a Convex deployment.
 */

/** Reset links are valid for 30 minutes, matching the email copy. */
export const RESET_TOKEN_TTL_MS = 30 * 60 * 1000;

export type ResetTokenState = "valid" | "expired" | "used";

/**
 * Classifies a stored token. A token that was already consumed is reported as
 * "used" even if it has also expired, because that is the more specific reason.
 */
export function getResetTokenState(
  token: { expiresAt: number; usedAt?: number | null },
  now: number = Date.now()
): ResetTokenState {
  if (token.usedAt !== undefined && token.usedAt !== null) return "used";
  if (token.expiresAt <= now) return "expired";
  return "valid";
}
