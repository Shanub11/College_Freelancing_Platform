import { v } from "convex/values";

/** A code row is deleted after this many wrong guesses. */
export const MAX_OTP_ATTEMPTS = 5;

/** Return shape shared by the OTP-consuming mutations. */
export const otpVerifyResultValidator = v.object({
  success: v.boolean(),
  error: v.optional(v.string()),
});

/**
 * One-way hashing for the 6-digit codes emailed during account flows.
 *
 * The plaintext code exists only in the email and in the browser that submits
 * it: `emailVerifications.otp` stores this digest, so a database read cannot
 * recover a live code. The scheme is the same SHA-256 used for link tokens in
 * `./resetTokenCrypto`, but implemented with Web Crypto because the writers and
 * readers here are ordinary Convex mutations rather than `"use node"` actions.
 */

const encoder = new TextEncoder();

/** Trims a submitted code so pasted whitespace cannot cause a false miss. */
export function normaliseOtp(code: string): string {
  return code.trim();
}

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** SHA-256 hex digest of a code. Deterministic and irreversible. */
export async function hashOtp(code: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(normaliseOtp(code))
  );
  return toHex(digest);
}

/**
 * True when `submitted` hashes to the stored digest. Both sides are fixed-length
 * hex, so the comparison runs over the whole value without an early exit.
 */
export async function otpMatches(
  storedHash: string | undefined,
  submitted: string
): Promise<boolean> {
  if (!storedHash) return false;
  const submittedHash = await hashOtp(submitted);
  if (storedHash.length !== submittedHash.length) return false;

  let difference = 0;
  for (let index = 0; index < storedHash.length; index++) {
    difference |= storedHash.charCodeAt(index) ^ submittedHash.charCodeAt(index);
  }
  return difference === 0;
}
