import { v } from "convex/values";
import { internalAction } from "./_generated/server";
import { emailShell, FROM_EMAIL, sendTransactionalEmailDetailed } from "./lib/brevo";

/**
 * Operational check: sends one email through the same Brevo path the app uses,
 * then polls Brevo's own logs for that message and reports whether it was
 * actually delivered.
 *
 * Run it with `scripts/brevo-check.sh <email>`. A 2xx from the send API only
 * means Brevo accepted the request; an unvalidated sender is rejected
 * afterwards, which is why this reports the `delivered` event and never treats
 * acceptance as success.
 */
export const sendTestEmail = internalAction({
  args: {
    to: v.string(),
    waitSeconds: v.optional(v.number()),
  },
  returns: v.object({
    status: v.string(),
    from: v.string(),
    to: v.string(),
    subject: v.string(),
    messageId: v.union(v.string(), v.null()),
    reason: v.union(v.string(), v.null()),
    events: v.array(v.string()),
  }),
  handler: async (_ctx, args) => {
    const to = args.to.trim();
    const waitMs = Math.min(Math.max((args.waitSeconds ?? 60) * 1000, 0), 240_000);
    const subject = `CollegeGig delivery check ${new Date().toISOString()}`;

    const base = {
      from: FROM_EMAIL,
      to,
      subject,
      messageId: null as string | null,
      reason: null as string | null,
      events: [] as string[],
    };

    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(to)) {
      console.log(`[brevo-check] status=invalid_recipient to=${to}`);
      return { ...base, status: "invalid_recipient" };
    }

    const apiKey = process.env.BREVO_API_KEY;
    if (!apiKey) {
      console.log("[brevo-check] status=send_failed reason=BREVO_API_KEY is not set on this deployment");
      return { ...base, status: "send_failed", reason: "BREVO_API_KEY is not set on this deployment" };
    }

    const sent = await sendTransactionalEmailDetailed({
      to,
      subject,
      html: emailShell(
        "Delivery check",
        "<p>This is a one-off deliverability check from the CollegeGig ops script.</p>" +
          "<p>If you can read this, Brevo delivery works for the configured sender.</p>"
      ),
    });

    if (!sent.ok) {
      const reason =
        "Brevo refused the send. Check the deployment logs for the API response " +
        "(a 401 means a bad BREVO_API_KEY, a 400 usually means an invalid sender).";
      console.log(`[brevo-check] status=send_failed from=${FROM_EMAIL} reason=${reason}`);
      return { ...base, status: "send_failed", reason };
    }

    const headers = { "api-key": apiKey, accept: "application/json" };
    const deadline = Date.now() + waitMs;
    let messageId: string | null = sent.messageId;
    let uuid: string | null = null;
    let events: string[] = [];
    let reason: string | null = null;

    while (true) {
      try {
        // The send response carries the message id; fall back to the (slower)
        // email list only if Brevo omitted it.
        if (!messageId) {
          const listRes = await fetch(
            `https://api.brevo.com/v3/smtp/emails?limit=25&email=${encodeURIComponent(to)}`,
            { headers }
          );
          if (listRes.ok) {
            const list: any = await listRes.json();
            const match = (list?.transactionalEmails ?? []).find(
              (e: any) => e?.subject === subject
            );
            if (match) {
              messageId = match.messageId ?? null;
              uuid = match.uuid ?? null;
            }
          }
        }

        if (messageId) {
          const evRes = await fetch(
            `https://api.brevo.com/v3/smtp/statistics/events?limit=30&messageId=${encodeURIComponent(
              messageId
            )}`,
            { headers }
          );
          if (evRes.ok) {
            const ev: any = await evRes.json();
            const mine = (ev?.events ?? []).filter(
              (e: any) => !e?.messageId || e.messageId === messageId
            );
            events = mine.map(
              (e: any) => `${e.event}${e.reason ? `: ${e.reason}` : ""}`
            );
            const errorEvent = mine.find((e: any) => e.event === "error");
            if (errorEvent?.reason) reason = errorEvent.reason;
            if (mine.some((e: any) => e.event === "delivered")) {
              const line = `[brevo-check] status=delivered from=${FROM_EMAIL} to=${to} events=${events.join(
                " | "
              )}`;
              console.log(line);
              return { ...base, status: "delivered", messageId, events };
            }
            if (errorEvent) {
              const line = `[brevo-check] status=error from=${FROM_EMAIL} to=${to} reason=${
                reason ?? "unknown"
              }`;
              console.log(line);
              return { ...base, status: "error", messageId, reason, events };
            }
          }
        }
      } catch (err) {
        console.log(`[brevo-check] poll error: ${err instanceof Error ? err.message : String(err)}`);
      }

      if (Date.now() >= deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 3000));
    }

    const status = messageId ? "accepted_not_delivered" : "accepted";
    console.log(
      `[brevo-check] status=${status} from=${FROM_EMAIL} to=${to} messageId=${
        messageId ?? "unknown"
      } events=${events.join(" | ") || "none"} uuid=${uuid ?? "-"}`
    );
    return { ...base, status, messageId, reason, events };
  },
});
