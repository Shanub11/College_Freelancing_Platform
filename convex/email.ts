"use node";
import { internalAction } from "./_generated/server";
import { v } from "convex/values";
import { computeFreelancerPayout } from "./lib/fees";
import { APP_URL, FROM_EMAIL, FROM_NAME, escapeHtml } from "./lib/brevo";

declare const process: any;

// Email templates for each notification type.
// All emails are sent via Brevo (formerly Sendinblue).
// BREVO_API_KEY must be set in Convex environment variables.

const BREVO_API_URL = "https://api.brevo.com/v3/smtp/email";

async function sendBrevoEmail(
  toEmail: string,
  toName: string,
  subject: string,
  htmlContent: string
): Promise<void> {
  const apiKey = process.env.BREVO_API_KEY;

  if (!apiKey) {
    // In development without Brevo key, log the email instead of failing.
    console.log(
      `[DEV EMAIL] To: ${toEmail} | Subject: ${subject} | Body: ${htmlContent}`
    );
    return;
  }

  const response = await fetch(BREVO_API_URL, {
    method: "POST",
    headers: {
      "api-key": apiKey,
      "Content-Type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      sender: { name: FROM_NAME, email: FROM_EMAIL },
      to: [{ email: toEmail, name: toName }],
      subject,
      htmlContent,
    }),
  });

  if (!response.ok) {
    const errorText = await response.text();
    // Log but do not throw — email failure should never crash the main flow.
    console.error(
      `[Brevo] Failed to send email to ${toEmail}. ` +
      `Status: ${response.status}. Error: ${errorText}`
    );
  }
}

function baseTemplate(title: string, bodyHtml: string, ctaUrl?: string, ctaLabel?: string): string {
  const cta = ctaUrl && ctaLabel
    ? `<div style="text-align:center;margin:32px 0;">
        <a href="${escapeHtml(ctaUrl)}" 
           style="background:#2563eb;color:#fff;padding:12px 28px;border-radius:8px;
                  text-decoration:none;font-weight:600;font-size:15px;display:inline-block;">
          ${escapeHtml(ctaLabel)}
        </a>
       </div>`
    : "";

  return `
    <!DOCTYPE html>
    <html>
    <head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
    <body style="margin:0;padding:0;background:#f3f4f6;font-family:Arial,sans-serif;">
      <table width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:40px 0;">
        <tr><td align="center">
          <table width="600" cellpadding="0" cellspacing="0" 
                 style="background:#fff;border-radius:12px;overflow:hidden;
                        box-shadow:0 2px 8px rgba(0,0,0,0.08);max-width:600px;width:100%;">
            <!-- Header -->
            <tr>
              <td style="background:#2563eb;padding:24px 32px;">
                <span style="color:#fff;font-size:22px;font-weight:700;">CollegeGig</span>
              </td>
            </tr>
            <!-- Title -->
            <tr>
              <td style="padding:32px 32px 0 32px;">
                <h1 style="margin:0;font-size:22px;color:#111827;font-weight:700;">${title}</h1>
              </td>
            </tr>
            <!-- Body -->
            <tr>
              <td style="padding:16px 32px 0 32px;font-size:15px;color:#374151;line-height:1.7;">
                ${bodyHtml}
              </td>
            </tr>
            <!-- CTA -->
            <tr><td>${cta}</td></tr>
            <!-- Footer -->
            <tr>
              <td style="padding:24px 32px;border-top:1px solid #e5e7eb;margin-top:32px;">
                <p style="margin:0;font-size:12px;color:#9ca3af;">
                  You received this email because you have an account on CollegeGig.<br>
                  &copy; ${new Date().getFullYear()} CollegeGig. All rights reserved.
                </p>
              </td>
            </tr>
          </table>
        </td></tr>
      </table>
    </body>
    </html>
  `;
}

// ─── Exported Email Actions ────────────────────────────────────────────────

/**
 * Operational alert to the founder/ops inboxes listed in ADMIN_EMAILS.
 *
 * Admin queues are pull-only: a dispute, a failed payout or an escrow that is
 * stuck mid-transfer is invisible until someone logs in. This pushes the same
 * event by email. Falls back to the support inbox when ADMIN_EMAILS is unset so
 * a misconfigured deployment still gets the alert.
 */
export const sendAdminAlert = internalAction({
  args: {
    subject: v.string(),
    summary: v.string(),
    details: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    const recipients = (process.env.ADMIN_EMAILS || "support@collegegig.in")
      .split(",")
      .map((entry: string) => entry.trim())
      .filter(Boolean);

    const body = `
      <p>${escapeHtml(args.summary)}</p>
      ${
        args.details
          ? `<pre style="background:#f9fafb;border:1px solid #e5e7eb;border-radius:8px;padding:12px;white-space:pre-wrap;font-size:13px;color:#374151;">${escapeHtml(
              args.details
            )}</pre>`
          : ""
      }
      <p style="font-size:13px;color:#6b7280;">Sent automatically by CollegeGig operations monitoring.</p>
    `;

    for (const toEmail of recipients) {
      try {
        await sendBrevoEmail(
          toEmail,
          "CollegeGig Ops",
          `[CollegeGig Ops] ${args.subject}`,
          baseTemplate("Operations alert", body, `${APP_URL}/admin`, "Open Admin")
        );
      } catch (error) {
        console.error(`[Brevo] Failed to send ops alert to ${toEmail}:`, error);
      }
    }

    return null;
  },
});

export const sendNewProposalEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    projectTitle: v.string(),
    freelancerName: v.string(),
    proposedPrice: v.number(),
    projectId: v.string(),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    const subject = `New proposal on "${escapeHtml(args.projectTitle)}"`;
    const body = `
      <p>Hi ${escapeHtml(args.toName)},</p>
      <p>
        <strong>${escapeHtml(args.freelancerName)}</strong> has submitted a proposal for your project
        <strong>"${escapeHtml(args.projectTitle)}"</strong>.
      </p>
      <table style="background:#f9fafb;border-radius:8px;padding:16px;width:100%;margin:16px 0;">
        <tr>
          <td style="color:#6b7280;font-size:14px;">Proposed Price</td>
          <td style="font-weight:700;color:#111827;text-align:right;">
            ₹${args.proposedPrice.toLocaleString("en-IN")}
          </td>
        </tr>
      </table>
      <p>Log in to review the proposal, read their cover letter, and accept or reject it.</p>
    `;
    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      subject,
      baseTemplate(
        "You have a new proposal!",
        body,
        `${APP_URL}/dashboard`,
        "View Proposal"
      )
    );
    return null;
  },
});

export const sendProposalAcceptedEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    projectTitle: v.string(),
    agreedPrice: v.number(),
    orderId: v.string(),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    const subject = `Your proposal for "${escapeHtml(args.projectTitle)}" was accepted!`;
    const body = `
      <p>Hi ${escapeHtml(args.toName)},</p>
      <p>Great news! Your proposal for <strong>"${escapeHtml(args.projectTitle)}"</strong> has been accepted.</p>
      <table style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;
                    padding:16px;width:100%;margin:16px 0;">
        <tr>
          <td style="color:#166534;font-size:14px;">Agreed Price</td>
          <td style="font-weight:700;color:#166534;text-align:right;">
            ₹${args.agreedPrice.toLocaleString("en-IN")}
          </td>
        </tr>
        <tr>
          <td style="color:#166534;font-size:14px;padding-top:8px;">Your Payout</td>
          <td style="font-weight:700;color:#166534;text-align:right;padding-top:8px;">
            ₹${computeFreelancerPayout(args.agreedPrice).toLocaleString("en-IN")}
          </td>
        </tr>
      </table>
      <p>
        The client is completing payment. Once payment is confirmed, your order will 
        activate and the clock starts. Log in to check the status.
      </p>
    `;
    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      subject,
      baseTemplate(
        "Proposal Accepted 🎉",
        body,
        `${APP_URL}/dashboard`,
        "View My Orders"
      )
    );
    return null;
  },
});

export const sendOrderSubmittedEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    orderTitle: v.string(),
    freelancerName: v.string(),
    orderId: v.string(),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    const subject = `Work submitted for "${escapeHtml(args.orderTitle)}" — your review needed`;
    const body = `
      <p>Hi ${escapeHtml(args.toName)},</p>
      <p>
        <strong>${escapeHtml(args.freelancerName)}</strong> has submitted their work for your order
        <strong>"${escapeHtml(args.orderTitle)}"</strong>.
      </p>
      <div style="background:#fefce8;border:1px solid #fde047;border-radius:8px;
                  padding:16px;margin:16px 0;">
        <p style="margin:0;color:#713f12;font-weight:600;">⏰ Action required within 3 days</p>
        <p style="margin:8px 0 0 0;color:#92400e;font-size:14px;">
          If you do not respond within 3 days the order will be automatically approved 
          and funds will be released to the freelancer.
        </p>
      </div>
      <p>Log in to review the delivery, request revisions, or approve and release funds.</p>
    `;
    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      subject,
      baseTemplate(
        "Work has been submitted for your review",
        body,
        `${APP_URL}/dashboard`,
        "Review Delivery"
      )
    );
    return null;
  },
});

export const sendDisputeOpenedEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    disputeReason: v.string(),
    projectTitle: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    const subject = "A support ticket has been opened on your account";
    const body = `
      <p>Hi ${escapeHtml(args.toName)},</p>
      <p>
        A support ticket has been opened 
        ${args.projectTitle ? `for project <strong>"${escapeHtml(args.projectTitle)}"</strong>` : ""}.
      </p>
      <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;
                  padding:16px;margin:16px 0;">
        <p style="margin:0;color:#7f1d1d;font-weight:600;">Reason provided:</p>
        <p style="margin:8px 0 0 0;color:#991b1b;font-size:14px;">${escapeHtml(args.disputeReason)}</p>
      </div>
      <p>
        Our admin team will review this ticket and contact both parties. 
        Please log in to check for updates.
      </p>
    `;
    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      subject,
      baseTemplate(
        "Support Ticket Opened",
        body,
        `${APP_URL}/dashboard`,
        "View Dashboard"
      )
    );
    return null;
  },
});

export const sendPaymentReceivedEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    orderTitle: v.string(),
    amount: v.number(),
    clientName: v.string(),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    const subject = `Payment confirmed — "${escapeHtml(args.orderTitle)}" is now active`;
    const payout = computeFreelancerPayout(args.amount);
    const body = `
      <p>Hi ${escapeHtml(args.toName)},</p>
      <p>
        Payment has been confirmed for your order 
        <strong>"${escapeHtml(args.orderTitle)}"</strong> from 
        <strong>${escapeHtml(args.clientName)}</strong>. Your order is now active!
      </p>
      <table style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;
                    padding:16px;width:100%;margin:16px 0;">
        <tr>
          <td style="color:#166534;font-size:14px;">Order Value</td>
          <td style="font-weight:700;color:#166534;text-align:right;">
            ₹${args.amount.toLocaleString("en-IN")}
          </td>
        </tr>
        <tr>
          <td style="color:#166534;font-size:14px;padding-top:8px;">
            Your Payout (after 10% fee)
          </td>
          <td style="font-weight:700;color:#166534;text-align:right;padding-top:8px;">
            ₹${payout.toLocaleString("en-IN")}
          </td>
        </tr>
      </table>
      <p>Log in to view the full order requirements and start working.</p>
    `;
    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      subject,
      baseTemplate(
        "Payment Received — Start Working! 🚀",
        body,
        `${APP_URL}/dashboard`,
        "View My Orders"
      )
    );
    return null;
  },
});

// ─── Contact Form Notification ─────────────────────────────────────────────

export const sendContactNotification = internalAction({
  args: {
    name: v.string(),
    email: v.string(),
    subject: v.string(),
    messageId: v.id("contactMessages"),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {

    // 1. Notify admin / support team
    try {
      const adminSubject = `[CollegeGig Support] New contact message: ${escapeHtml(args.subject)}`;
      const adminBody = `
        <p>A new contact form submission has been received.</p>
        <table style="background:#f9fafb;border-radius:8px;padding:16px;width:100%;margin:16px 0;">
          <tr>
            <td style="color:#6b7280;font-size:14px;padding:4px 8px;">Name</td>
            <td style="font-weight:700;color:#111827;text-align:right;padding:4px 8px;">${escapeHtml(args.name)}</td>
          </tr>
          <tr>
            <td style="color:#6b7280;font-size:14px;padding:4px 8px;">Email</td>
            <td style="font-weight:700;color:#111827;text-align:right;padding:4px 8px;">${escapeHtml(args.email)}</td>
          </tr>
          <tr>
            <td style="color:#6b7280;font-size:14px;padding:4px 8px;">Subject</td>
            <td style="font-weight:700;color:#111827;text-align:right;padding:4px 8px;">${escapeHtml(args.subject)}</td>
          </tr>
        </table>
        <p>View the full message and respond in the admin panel.</p>
      `;

      await sendBrevoEmail(
        "support@collegegig.in",
        "CollegeGig Support",
        adminSubject,
        baseTemplate(
          "New Contact Form Submission",
          adminBody,
          `${APP_URL}/admin/contact`,
          "View in Admin Panel"
        )
      );
    } catch (err) {
      console.error("[Brevo] Failed to send admin notification for contact form:", err);
    }

    // 2. Send confirmation email to the user
    try {
      const userSubject = "We've received your message — CollegeGig Support";
      const userBody = `
        <p>Hi ${escapeHtml(args.name)},</p>
        <p>
          Thank you for reaching out! We've received your message regarding
          <strong>"${escapeHtml(args.subject)}"</strong>.
        </p>
        <div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;
                    padding:16px;margin:16px 0;">
          <p style="margin:0;color:#166534;font-weight:600;">What happens next?</p>
          <p style="margin:8px 0 0 0;color:#15803d;font-size:14px;">
            Our support team will review your message and get back to you within
            <strong>1 business day</strong> (Mon–Sat, 9 AM–6 PM IST).
          </p>
        </div>
        <p>
          If your issue is urgent, you can also email us directly at
          <a href="mailto:support@collegegig.in" style="color:#2563eb;">support@collegegig.in</a>.
        </p>
      `;

      await sendBrevoEmail(
        args.email,
        args.name,
        userSubject,
        baseTemplate(
          "We've Got Your Message!",
          userBody,
          `${APP_URL}/contact`,
          "Visit CollegeGig"
        )
      );
    } catch (err) {
      console.error("[Brevo] Failed to send user confirmation for contact form:", err);
    }

    return null;
  },
});

// ─── Additional lifecycle notifications ────────────────────────────────────

export const sendProposalRejectedEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    projectTitle: v.string(),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      `Update on your proposal for "${escapeHtml(args.projectTitle)}"`,
      baseTemplate(
        "Proposal update",
        `<p>Hi ${escapeHtml(args.toName)},</p>
         <p>The client has chosen another freelancer for
            <strong>"${escapeHtml(args.projectTitle)}"</strong>.</p>
         <p>This is normal — most freelancers send several proposals before winning one.
            Keep your profile and gigs fresh and you will get the next one.</p>`,
        `${APP_URL}/dashboard?tab=browse`,
        "Browse more projects"
      )
    );
    return null;
  },
});

export const sendOrderCancelledEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    orderTitle: v.string(),
    refunded: v.boolean(),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      `Order cancelled — "${escapeHtml(args.orderTitle)}"`,
      baseTemplate(
        "Order cancelled",
        `<p>Hi ${escapeHtml(args.toName)},</p>
         <p>The order <strong>"${escapeHtml(args.orderTitle)}"</strong> has been cancelled.</p>
         <p>${args.refunded
            ? "The escrowed amount has been refunded to the original payment method. Banks usually take 5–7 working days to reflect it."
            : "No funds were captured for this order."}</p>`,
        `${APP_URL}/dashboard?tab=orders`,
        "View orders"
      )
    );
    return null;
  },
});

export const sendDisputeResolvedEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    orderTitle: v.string(),
    resolution: v.string(),
    notes: v.string(),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      `Support ticket resolved — "${escapeHtml(args.orderTitle)}"`,
      baseTemplate(
        "Your support ticket was resolved",
        `<p>Hi ${escapeHtml(args.toName)},</p>
         <p>Our team has resolved the ticket for <strong>"${escapeHtml(args.orderTitle)}"</strong>.</p>
         <div style="background:#f9fafb;border-radius:8px;padding:16px;margin:16px 0;">
           <p style="margin:0;color:#6b7280;font-size:13px;">Outcome</p>
           <p style="margin:4px 0 0 0;font-weight:600;color:#111827;">${escapeHtml(args.resolution)}</p>
           <p style="margin:12px 0 0 0;color:#374151;font-size:14px;">${escapeHtml(args.notes)}</p>
         </div>`,
        `${APP_URL}/dashboard?tab=orders`,
        "View order"
      )
    );
    return null;
  },
});

export const sendVerificationDecisionEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    approved: v.boolean(),
    adminNotes: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      args.approved
        ? "You are now a verified student on CollegeGig"
        : "Your CollegeGig verification needs attention",
      baseTemplate(
        args.approved ? "Verification approved 🎉" : "Verification not approved",
        args.approved
          ? `<p>Hi ${escapeHtml(args.toName)},</p>
             <p>Your student verification was approved. Your profile now shows the
                verified badge, which clients filter for.</p>
             <p>Make sure your gigs are published so clients can find you.</p>`
          : `<p>Hi ${escapeHtml(args.toName)},</p>
             <p>We could not approve your student verification.</p>
             ${args.adminNotes
               ? `<div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:16px;margin:16px 0;">
                    <p style="margin:0;color:#7f1d1d;font-weight:600;">Reviewer notes</p>
                    <p style="margin:8px 0 0 0;color:#991b1b;font-size:14px;">${escapeHtml(args.adminNotes)}</p>
                  </div>`
               : ""}
             <p>You can correct the details and submit again from your dashboard.</p>`,
        `${APP_URL}/dashboard?tab=verification`,
        "Open verification"
      )
    );
    return null;
  },
});

export const sendEmailVerificationEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    verifyUrl: v.string(),
    expiresInHours: v.number(),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      "Verify your CollegeGig email",
      baseTemplate(
        "Verify your email",
        `<p>Hi ${escapeHtml(args.toName)},</p>
         <p>Confirm this address for your CollegeGig account so we can send you
            order updates and keep your account secure.</p>
         <p>Click the button below to verify your email. This link expires in
            ${args.expiresInHours} hours and can be used only once.</p>
         <p style="font-size:13px;color:#6b7280;word-break:break-all;">
           If the button does not work, copy this address into your browser:<br>
           ${escapeHtml(args.verifyUrl)}
         </p>
         <p style="font-size:13px;color:#6b7280;">
           If you did not create a CollegeGig account, you can ignore this email.
         </p>`,
        args.verifyUrl,
        "Verify email address"
      )
    );
    return null;
  },
});

export const sendPasswordResetEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    resetUrl: v.string(),
    expiresInMinutes: v.number(),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      "Reset your CollegeGig password",
      baseTemplate(
        "Reset your password",
        `<p>Hi ${escapeHtml(args.toName)},</p>
         <p>We received a request to reset the password for your CollegeGig account.</p>
         <p>Click the button below to choose a new password. This link
            expires in ${args.expiresInMinutes} minutes and can be used only once.</p>
         <p style="font-size:13px;color:#6b7280;word-break:break-all;">
           If the button does not work, copy this address into your browser:<br>
           ${escapeHtml(args.resetUrl)}
         </p>
         <p style="font-size:13px;color:#6b7280;">
           If you did not request a reset, you can safely ignore this email — your password will not change.
         </p>`,
        args.resetUrl,
        "Choose a new password"
      )
    );
    return null;
  },
});

export const sendPasswordChangedEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    method: v.union(v.literal("reset"), v.literal("change")),
    changedAt: v.number(),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    const when = new Date(args.changedAt).toUTCString();
    const how =
      args.method === "reset"
        ? "reset using an emailed reset link"
        : "changed from your account settings";

    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      "Your CollegeGig password was changed",
      baseTemplate(
        "Your password was changed",
        `<p>Hi ${escapeHtml(args.toName)},</p>
         <p>The password for your CollegeGig account was <strong>${how}</strong>
            on ${escapeHtml(when)}. All other signed-in devices were signed out.</p>
         <div style="background:#fef2f2;border:1px solid #fecaca;border-radius:8px;padding:16px;margin:16px 0;">
           <p style="margin:0;color:#7f1d1d;font-weight:600;">If this wasn't you</p>
           <p style="margin:8px 0 0 0;color:#991b1b;font-size:14px;">
             Contact us immediately at
             <a href="mailto:support@collegegig.in" style="color:#991b1b;">support@collegegig.in</a>
             so we can secure your account and review recent activity.
           </p>
         </div>
         <p>If you made this change, you can ignore this email.</p>`,
        `${APP_URL}/forgot-password`,
        "Reset your password"
      )
    );
    return null;
  },
});

export const sendEmailChangedEmail = internalAction({
  args: { toEmail: v.string(), newEmail: v.string() },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendBrevoEmail(
      args.toEmail,
      "CollegeGig user",
      "Your CollegeGig email address was changed",
      baseTemplate(
        "Email address changed",
        `<p>The email address on your CollegeGig account was changed to
            <strong>${escapeHtml(args.newEmail)}</strong>.</p>
         <p>If you did not make this change, reply to this email immediately or contact
            support@collegegig.in so we can secure your account.</p>`,
        `${APP_URL}/dashboard?tab=settings`,
        "Review account settings"
      )
    );
    return null;
  },
});

export const sendEmailAddedEmail = internalAction({
  args: { toEmail: v.string(), previousEmail: v.optional(v.string()) },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendBrevoEmail(
      args.toEmail,
      "CollegeGig user",
      "This email is now on a CollegeGig account",
      baseTemplate(
        "Email added to a CollegeGig account",
        `<p>This address (<strong>${escapeHtml(args.toEmail)}</strong>) was just added
            as the login email for a CollegeGig account${args.previousEmail ? `, replacing ${escapeHtml(args.previousEmail)}` : ""}.</p>
         <p>If you did not make this change, reply to this email immediately or contact
            support@collegegig.in so we can secure the account.</p>`,
        `${APP_URL}/dashboard?tab=settings`,
        "Review account settings"
      )
    );
    return null;
  },
});

export const sendPaymentReleasedEmail = internalAction({
  args: {
    toEmail: v.string(),
    toName: v.string(),
    orderTitle: v.string(),
    amount: v.number(),
  },
  returns: v.null(),
  handler: async (_ctx, args) => {
    await sendBrevoEmail(
      args.toEmail,
      args.toName,
      `Payment released — "${escapeHtml(args.orderTitle)}"`,
      baseTemplate(
        "Your payout is on the way",
        `<p>Hi ${escapeHtml(args.toName)},</p>
         <p>Escrow for <strong>"${escapeHtml(args.orderTitle)}"</strong> has been released.</p>
         <table style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:16px;width:100%;margin:16px 0;">
           <tr>
             <td style="color:#166534;font-size:14px;">Payout</td>
             <td style="font-weight:700;color:#166534;text-align:right;">
               ₹${computeFreelancerPayout(args.amount).toLocaleString("en-IN")}
             </td>
           </tr>
         </table>
         <p>It reaches your linked bank account according to Razorpay's settlement schedule.</p>`,
        `${APP_URL}/dashboard?tab=earnings`,
        "View earnings"
      )
    );
    return null;
  },
});
