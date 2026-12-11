/**
 * AES-256-GCM for chat message text on the default Convex runtime.
 *
 * `convex/chat.ts` sends and reads messages inside a mutation and a query, so it
 * cannot import `./encryption.ts` — that module starts with `"use node"` and
 * only Node actions may use it. This module performs the same encryption with
 * the Web Crypto API, which the default runtime provides, and emits the same
 * wire format described in `./messageFormat.ts`:
 *
 *     enc:<iv hex>:<auth tag hex>:<ciphertext hex>
 *
 * That shared format is what lets the Node data-export action
 * (`convex/dataExport.ts`) decrypt messages written here, and `parseCiphertext`
 * is what keeps plaintext rows recognisable as plaintext.
 */

import {
  AUTH_TAG_BYTES,
  ENCRYPTED_PREFIX,
  IV_BYTES,
  parseCiphertext,
} from "./messageFormat";

declare const process: {
  env: Record<string, string | undefined>;
};

const ALGORITHM = "AES-GCM";
const TAG_BITS = AUTH_TAG_BYTES * 8;

/** Shown instead of ciphertext when a message cannot be decrypted (e.g. the
 * key was rotated without re-encrypting). Never renders raw ciphertext. */
export const UNDECRYPTABLE_MESSAGE = "[Unable to decrypt this message]";

function getKeyHex(): string {
  const hexKey = process.env.MESSAGE_ENCRYPTION_KEY;
  if (!hexKey) {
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

  return hexKey;
}

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

async function getKey(): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    hexToBytes(getKeyHex()),
    { name: ALGORITHM },
    false,
    ["encrypt", "decrypt"]
  );
}

/**
 * Encrypts message text for storage. Throws when the key is missing, so a send
 * can never silently persist plaintext.
 */
export async function encryptMessage(plaintext: string): Promise<string> {
  const key = await getKey();
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));

  // Web Crypto returns ciphertext followed by the authentication tag.
  const sealed = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: ALGORITHM, iv, tagLength: TAG_BITS },
      key,
      new TextEncoder().encode(plaintext)
    )
  );
  const tagStart = sealed.length - AUTH_TAG_BYTES;
  const ciphertext = sealed.slice(0, tagStart);
  const authTag = sealed.slice(tagStart);

  return `${ENCRYPTED_PREFIX}${bytesToHex(iv)}:${bytesToHex(
    authTag
  )}:${bytesToHex(ciphertext)}`;
}

/**
 * Decrypts a stored message for its readers.
 *
 * Anything not in the ciphertext format is plaintext — including a legacy row
 * that happens to start with "enc:" — and passes through untouched. Valid
 * ciphertext that cannot be opened (wrong key, tampering) yields a placeholder
 * rather than ciphertext, so a key rotation degrades visibly instead of
 * garbling the chat.
 */
export async function decryptMessage(value: string): Promise<string> {
  const parts = parseCiphertext(value);
  if (!parts) return value;

  try {
    const ciphertext = hexToBytes(parts.ciphertextHex);
    const authTag = hexToBytes(parts.authTagHex);
    const sealed = new Uint8Array(ciphertext.length + authTag.length);
    sealed.set(ciphertext, 0);
    sealed.set(authTag, ciphertext.length);

    const plaintext = await crypto.subtle.decrypt(
      {
        name: ALGORITHM,
        iv: hexToBytes(parts.ivHex),
        tagLength: TAG_BITS,
      },
      await getKey(),
      sealed
    );
    return new TextDecoder().decode(plaintext);
  } catch (error) {
    console.error("[Encryption] Decryption failed:", error);
    return UNDECRYPTABLE_MESSAGE;
  }
}
