/**
 * Minimal Brevo (transactional email) client for the Convex default (V8)
 * runtime. `convex/email.ts` uses "use node" and cannot be imported from
 * V8 modules such as the auth providers, so the sender lives here instead.
 */

declare const process: any;

const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";

// The sender must be a validated sender (or on an authenticated domain) in
// Brevo; otherwise Brevo accepts the API call and then drops the message with
// "the sender you used ... is not valid". Override through the deployment
// environment so a validated address can be used without a code change.
export const FROM_EMAIL =
  process.env.BREVO_FROM_EMAIL || "notifications@collegegig.in";
export const FROM_NAME = process.env.BREVO_FROM_NAME || "CollegeGig";

export const APP_URL =
  process.env.APP_URL ||
  process.env.SITE_URL ||
  "https://www.collegegig.in";

/**
 * Escapes a value for HTML text and quoted-attribute contexts.
 *
 * Every user-controlled string interpolated into an email body, title or href
 * must pass through this function; otherwise a name or project title can inject
 * markup (links, images, tracking pixels) into mail sent from our domain.
 */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function emailShell(
  title: string,
  bodyHtml: string,
  ctaUrl?: string,
  ctaLabel?: string
): string {
  const cta =
    ctaUrl && ctaLabel
      ? `<div style="text-align:center;margin:32px 0;">
           <a href="${escapeHtml(ctaUrl)}" style="background:#2563eb;color:#fff;padding:12px 28px;border-radius:8px;text-decoration:none;font-weight:600;font-size:15px;display:inline-block;">${escapeHtml(ctaLabel)}</a>
         </div>`
      : "";

  return `<!DOCTYPE html>
  <html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
  <body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
    <table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:40px 0;">
      <tr><td align="center">
        <table width="600" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;max-width:600px;width:100%;">
          <tr><td style="background:#2563eb;padding:24px 32px;">
            <span style="color:#fff;font-size:22px;font-weight:700;">CollegeGig</span>
          </td></tr>
          <tr><td style="padding:32px 32px 0 32px;">
            <h1 style="margin:0;font-size:22px;color:#111827;font-weight:700;">${title}</h1>
          </td></tr>
          <tr><td style="padding:16px 32px 0 32px;font-size:15px;color:#374151;line-height:1.7;">
            ${bodyHtml}
          </td></tr>
          <tr><td>${cta}</td></tr>
          <tr><td style="padding:24px 32px;border-top:1px solid #e5e7eb;">
            <p style="margin:0;font-size:12px;color:#9ca3af;">
              You received this email because you have an account on CollegeGig.<br>
              &copy; ${new Date().getFullYear()} CollegeGig. All rights reserved.
            </p>
          </td></tr>
        </table>
      </td></tr>
    </table>
  </body></html>`;
}

/**
 * Sends an email through Brevo and returns the message id Brevo assigned.
 * Never throws: a failed email must not break the auth or account flow that
 * triggered it.
 */
export async function sendTransactionalEmailDetailed(args: {
  to: string;
  toName?: string;
  subject: string;
  html: string;
}): Promise<{ ok: boolean; messageId: string | null }> {
  const apiKey = process.env.BREVO_API_KEY;

  if (!apiKey) {
    console.log(
      `[DEV EMAIL] To: ${args.to} | Subject: ${args.subject} | ${args.html.replace(/\s+/g, " ").slice(0, 400)}`
    );
    return { ok: false, messageId: null };
  }

  try {
    const response = await fetch(BREVO_API_URL, {
      method: "POST",
      headers: {
        "api-key": apiKey,
        "Content-Type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify({
        sender: { name: FROM_NAME, email: FROM_EMAIL },
        to: [{ email: args.to, name: args.toName || args.to }],
        subject: args.subject,
        htmlContent: args.html,
      }),
    });

    if (!response.ok) {
      console.error(
        `[Brevo] Failed to send email to ${args.to}. Status: ${response.status}. ${await response.text()}`
      );
      return { ok: false, messageId: null };
    }
    const body: any = await response.json().catch(() => null);
    return { ok: true, messageId: body?.messageId ?? null };
  } catch (err) {
    console.error("[Brevo] Email send failed:", err);
    return { ok: false, messageId: null };
  }
}

/** Boolean wrapper used by the app flows, which only care about success. */
export async function sendTransactionalEmail(args: {
  to: string;
  toName?: string;
  subject: string;
  html: string;
}): Promise<boolean> {
  return (await sendTransactionalEmailDetailed(args)).ok;
}

/** Six-digit numeric OTP from a cryptographic generator, without modulo bias. */
export function generateOtp(): string {
  const range = 900000;
  // Largest multiple of `range` that fits in a uint32; values above it are
  // rejected so every six-digit code is equally likely.
  const limit = Math.floor(0x100000000 / range) * range;
  const values = new Uint32Array(1);
  do {
    crypto.getRandomValues(values);
  } while (values[0] >= limit);
  return String(100000 + (values[0] % range));
}
