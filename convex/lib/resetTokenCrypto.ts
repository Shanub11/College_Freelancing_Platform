"use node";

import { createHash, randomBytes } from "node:crypto";

/**
 * Node-only helpers for password reset links, used by the `"use node"` actions
 * in `convex/password.ts`. Only the hash is ever stored or emailed to us later;
 * the raw token exists in the email and the browser's URL.
 */

/** 256 bits of entropy, URL-safe so it can sit in a query parameter. */
export function generateResetToken(): string {
  return randomBytes(32).toString("base64url");
}

/** SHA-256 hex digest of a reset token. Deterministic and irreversible. */
export function hashResetToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}
