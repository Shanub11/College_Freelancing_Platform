/**
 * Short-lived capability URLs for private storage objects.
 *
 * `ctx.storage.getUrl()` returns a permanent, unauthenticated URL: anyone who
 * ever sees it (browser history, a screenshot, a forwarded link, Sentry
 * breadcrumbs) can open the file forever. That is not acceptable for KYC
 * documents or chat attachments.
 *
 * Instead, a query that has already authorized the caller (conversation
 * participant, admin) mints a URL to the `/files` HTTP route in this deployment
 * with an expiry and an HMAC over `storageId.expiry`. The route verifies the
 * signature, streams the bytes itself and never reveals the underlying storage
 * URL, so a leaked link dies within minutes and a guessed id alone opens
 * nothing.
 *
 * The HMAC key is `FILE_ACCESS_SECRET` when set, otherwise the existing
 * `MESSAGE_ENCRYPTION_KEY` (already required, 64 hex chars). No new secret is
 * mandatory for launch.
 */

declare const process: {
  env: Record<string, string | undefined>;
};

const TTL_MS = 10 * 60 * 1000;
// Rounding expiry up to a minute keeps the URL (and the signature) stable
// across the re-runs a live query does, so images do not reload constantly.
const BUCKET_MS = 60 * 1000;

function getSecret(): string {
  const secret =
    process.env.FILE_ACCESS_SECRET?.trim() ||
    process.env.MESSAGE_ENCRYPTION_KEY?.trim();
  if (!secret) {
    throw new Error(
      "[Files] Neither FILE_ACCESS_SECRET nor MESSAGE_ENCRYPTION_KEY is set, " +
        "so private file links cannot be signed."
    );
  }
  return secret;
}

function siteBaseUrl(): string {
  const site = process.env.CONVEX_SITE_URL?.trim();
  if (!site) {
    throw new Error(
      "[Files] CONVEX_SITE_URL is not set; cannot build private file links."
    );
  }
  return site.replace(/\/+$/, "");
}

function toHex(bytes: ArrayBuffer): string {
  let hex = "";
  for (const byte of new Uint8Array(bytes)) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

async function sign(payload: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(getSecret()),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  return toHex(
    await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload))
  );
}

/** Constant-time comparison of two hex digests. */
function equalDigests(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/** A `/files` URL for one storage object, valid for ~10 minutes. */
export async function signedFileUrl(
  storageId: string,
  now: number = Date.now()
): Promise<string> {
  const expiresAt = Math.ceil((now + TTL_MS) / BUCKET_MS) * BUCKET_MS;
  const signature = await sign(`${storageId}.${expiresAt}`);
  return `${siteBaseUrl()}/files?id=${encodeURIComponent(
    storageId
  )}&exp=${expiresAt}&sig=${signature}`;
}

/** True only for an unexpired, untampered signature for this storage id. */
export async function verifyFileSignature(
  storageId: string,
  expiresAt: number,
  signature: string,
  now: number = Date.now()
): Promise<boolean> {
  if (!Number.isFinite(expiresAt) || expiresAt < now) return false;
  if (!signature) return false;
  const expected = await sign(`${storageId}.${expiresAt}`);
  return equalDigests(expected, signature.toLowerCase());
}

export const FILE_ACCESS_TTL_MS = TTL_MS;
