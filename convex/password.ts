import { Email } from "@convex-dev/auth/providers/Email";
import { APP_URL, emailShell, escapeHtml, sendTransactionalEmail } from "./lib/brevo";

declare const process: { env: Record<string, string | undefined> };

/**
 * Password reset support for the `Password` provider.
 *
 * Flow (driven by the frontend in `src/components/ForgotPassword.tsx`):
 *   1. `signIn("password", { email, flow: "reset" })` — Convex Auth creates a
 *      single-use, expiring reset code and calls `sendVerificationRequest`.
 *   2. The user receives the code by email.
 *   3. `signIn("password", { email, code, newPassword, flow: "reset-verification" })`
 *      — Convex Auth verifies the code and replaces the stored credential.
 *
 * Token creation, expiry (15 minutes) and one-time use are handled by Convex
 * Auth itself, so no reset tokens ever touch our own tables.
 */
export const PasswordResetEmail = Email({
  id: "password-reset",
  maxAge: 60 * 15,
  async sendVerificationRequest({ identifier: email, token }) {
    // Local development has no mail provider. Log the code so the reset flow
    // stays testable (the same pattern as the OTP sender in verification.ts).
    if (!process.env.BREVO_API_KEY) {
      console.log(`[DEV MODE] Password reset code for ${email}: ${token}`);
    }

    const html = emailShell(
      "Reset your CollegeGig password",
      `<p>Hi,</p>
       <p>We received a request to reset the password for your CollegeGig account.</p>
       <div style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:20px;text-align:center;margin:20px 0;">
         <p style="margin:0 0 8px 0;color:#6b7280;font-size:13px;letter-spacing:0.08em;text-transform:uppercase;">Your reset code</p>
         <p style="margin:0;font-size:30px;font-weight:700;letter-spacing:0.25em;color:#111827;">${escapeHtml(token)}</p>
       </div>
       <p style="font-size:14px;color:#6b7280;">This code expires in 15 minutes and can be used once.</p>
       <p style="font-size:14px;color:#6b7280;">If you did not request a reset, you can safely ignore this email — your password will not change.</p>`,
      `${APP_URL}/forgot-password`,
      "Open CollegeGig"
    );

    await sendTransactionalEmail({
      to: email,
      subject: "Your CollegeGig password reset code",
      html,
    });
  },
});
