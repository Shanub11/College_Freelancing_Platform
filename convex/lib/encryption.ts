"use node";

import { createCipheriv, createDecipheriv, randomBytes } from "crypto";
import {
  ENCRYPTED_PREFIX,
  IV_BYTES,
  parseCiphertext,
} from "./messageFormat";

declare const process: {
  env: Record<string, string | undefined>;
};

const ALGORITHM = "aes-256-gcm";

function getKey(): Buffer {
  const hexKey = process.env.MESSAGE_ENCRYPTION_KEY;
  if (!hexKey) {
    // Convex does NOT set NODE_ENV the same way Node.js does, so the
    // previous `process.env.NODE_ENV === "production"` guard was unreliable.
    // In a local dev environment without the key the error below will surface
    // immediately during testing, ensuring developers set the key before launch.
    // IMPORTANT: Set MESSAGE_ENCRYPTION_KEY in the Convex Dashboard → Settings
    //            → Environment Variables before deploying to production.
    throw new Error(
      "[Encryption] MESSAGE_ENCRYPTION_KEY is not set. " +
      "Generate a 64-char hex key with: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\" " +
      "and add it to Convex Dashboard → Settings → Environment Variables."
    );
  }

  if (!/^[0-9a-fA-F]{64}$/.test(hexKey)) {
    throw new Error(
      "MESSAGE_ENCRYPTION_KEY must be a 64-character hex string (32 bytes)."
    );
  }

  return Buffer.from(hexKey, "hex");
}

export function encrypt(plaintext: string): string {
  const key = getKey();
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);

  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return `${ENCRYPTED_PREFIX}${iv.toString("hex")}:${authTag.toString(
    "hex"
  )}:${ciphertext.toString("hex")}`;
}

/**
 * Decrypts a stored value. Anything not in the ciphertext format (a legacy
 * plaintext row, or plaintext that happens to start with "enc:") is returned
 * untouched, as is ciphertext that cannot be opened (wrong key, tampering).
 * `isEncrypted` lets a caller tell the two apart.
 */
export function decrypt(value: string): string {
  const parts = parseCiphertext(value);
  if (!parts) return value;

  try {
    const decipher = createDecipheriv(
      ALGORITHM,
      getKey(),
      Buffer.from(parts.ivHex, "hex")
    );
    decipher.setAuthTag(Buffer.from(parts.authTagHex, "hex"));

    const plaintext = Buffer.concat([
      decipher.update(Buffer.from(parts.ciphertextHex, "hex")),
      decipher.final(),
    ]);
    return plaintext.toString("utf8");
  } catch (error) {
    console.error("[Encryption] Decryption failed:", error);
    return value;
  }
}

/** True for a value in the ciphertext wire format (see `./messageFormat.ts`). */
export function isEncrypted(value: string): boolean {
  return parseCiphertext(value) !== null;
}
