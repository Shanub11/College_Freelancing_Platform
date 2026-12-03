/**
 * Maps a password-reset action failure onto copy the user can act on.
 *
 * The server raises distinct messages for an invalid, expired or already-used
 * link (see `convex/accounts.ts#consumePasswordResetToken`); this keeps that
 * mapping in one testable place instead of inline in the page.
 */
export function friendlyResetError(raw: string): string {
  const message = raw.toLowerCase();
  if (message.includes("expired")) {
    return "This reset link has expired. Request a new one.";
  }
  // "invalid or has already been used" is the unknown-token message; it is
  // closer to "not valid" than to a known reused link.
  if (message.includes("invalid")) {
    return "This reset link is not valid. Request a new one.";
  }
  if (message.includes("already been used")) {
    return "This reset link has already been used. Request a new one.";
  }
  if (message.includes("google")) {
    return "This account signs in with Google, so there is no password to reset.";
  }
  return "We could not reset your password. Request a new link and try again.";
}
