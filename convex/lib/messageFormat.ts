/**
 * The ciphertext wire format shared by both chat encryption helpers:
 *
 *     enc:<iv hex>:<auth tag hex>:<ciphertext hex>
 *
 * `./messageCipher.ts` (Web Crypto, default runtime) and `./encryption.ts`
 * (Node, data export) both write and read this format, so its definition lives
 * here rather than being duplicated in each. This module imports no runtime
 * APIs, which lets a `"use node"` action and a mutation import it alike.
 */

export const ENCRYPTED_PREFIX = "enc:";
export const IV_BYTES = 16;
export const AUTH_TAG_BYTES = 16;

// 16-byte IV and auth tag (32 hex chars each) around a whole number of hex
// bytes, which is empty only for an empty plaintext.
const CIPHERTEXT_PATTERN =
  /^enc:([0-9a-f]{32}):([0-9a-f]{32}):((?:[0-9a-f]{2})*)$/i;

export type CiphertextParts = {
  ivHex: string;
  authTagHex: string;
  ciphertextHex: string;
};

/**
 * Returns the parts of a value in the wire format, or `null` for anything else.
 *
 * Message text is user-supplied, so a plaintext row may legitimately begin with
 * "enc:" ("enc: see the attached brief") or even look roughly shaped like
 * ciphertext. Only a whole-format match counts as ciphertext: callers use `null`
 * to recognise plaintext (readers pass it through, the backfill encrypts it).
 */
export function parseCiphertext(value: string): CiphertextParts | null {
  const match = CIPHERTEXT_PATTERN.exec(value);
  if (!match) return null;
  return {
    ivHex: match[1],
    authTagHex: match[2],
    ciphertextHex: match[3],
  };
}
