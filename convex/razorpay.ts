import { httpAction } from "./_generated/server";
import { internal } from "./_generated/api";
import { SimpleSentry } from "./lib/sentry";

declare const process: any;

// You'll need to store your RAZORPAY_WEBHOOK_SECRET as an environment variable in your Convex project settings.
const RAZORPAY_WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET!;
const RAZORPAY_KEY_ID = process.env.RAZORPAY_KEY_ID!;
const RAZORPAY_KEY_SECRET = process.env.RAZORPAY_KEY_SECRET!;

function bytesToHex(bytes: ArrayBuffer): string {
  return Array.from(new Uint8Array(bytes))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(value: string): Promise<string> {
  const encoded = new TextEncoder().encode(value);
  return bytesToHex(await crypto.subtle.digest("SHA-256", encoded));
}

export const handleRazorpayWebhook = httpAction(async (ctx, request) => {
  // Initialize Sentry for Convex (V8 Isolate environment)
  const sentry = new SimpleSentry(process.env.SENTRY_DSN || "");

  const signature = request.headers.get("x-razorpay-signature");
  const body = await request.text();

  if (!RAZORPAY_WEBHOOK_SECRET) {
    console.error("Razorpay webhook secret is not configured.");
    sentry.captureMessage("Razorpay webhook secret missing", "fatal");
    return new Response("Webhook not configured", { status: 500 });
  }

  if (!signature) {
    console.error("Razorpay webhook signature missing from headers.");
    sentry.captureMessage("Razorpay webhook signature missing", "warning");
    return new Response("Signature missing", { status: 401 });
  }

  // 1. Verify the webhook signature to ensure the request is from Razorpay.
  // We use the Web Crypto API available in the Convex runtime.
  try {
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(RAZORPAY_WEBHOOK_SECRET),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );

    const signatureBytes = new Uint8Array(
      signature.match(/.{1,2}/g)!.map((byte) => parseInt(byte, 16))
    );

    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      signatureBytes,
      encoder.encode(body)
    );

    if (!isValid) {
      console.error("Razorpay webhook verification failed: Signatures do not match.");
      sentry.captureMessage("Razorpay webhook signature mismatch", "error");
      return new Response("Webhook verification failed", { status: 401 });
    }
  } catch (err) {
    console.error("Error during Razorpay webhook verification:", err);
    sentry.captureException(err);
    return new Response("Webhook Error", { status: 400 });
  }

  // Tracked so a failure after the idempotency claim can release it again and
  // let Razorpay's retry actually reprocess the event.
  let claimedEventId: string | null = null;

  try {
    // 2. Handle the event
    const event = JSON.parse(body);
    const eventType = typeof event.event === "string" ? event.event : "unknown";
    const bodyHash = await sha256Hex(body);
    // Razorpay sends a unique id per event in this header. The payment or
    // account id in the body is not unique: two refund events for the same
    // payment would collapse into one event id. Only fall back to the body
    // hash when the header is missing, so identical redeliveries still dedupe.
    const headerEventId = request.headers.get("x-razorpay-event-id")?.trim();
    const providerEventId =
      headerEventId && headerEventId.length > 0
        ? headerEventId
        : `${eventType}:${bodyHash}`;

    claimedEventId = providerEventId;

    const claimed = await ctx.runMutation(
      internal.payments.claimRazorpayWebhookEvent,
      {
        eventId: providerEventId,
        eventType,
      }
    );

    if (!claimed) {
      return new Response(null, { status: 200 });
    }

    if (event.event === "payment.captured") {
      const paymentId = event.payload.payment.entity.id;
      const orderId = event.payload.payment.entity.order_id;

      // Fetch transfers using standard fetch instead of SDK
      const auth = btoa(`${RAZORPAY_KEY_ID}:${RAZORPAY_KEY_SECRET}`);
      const response = await fetch(`https://api.razorpay.com/v1/payments/${paymentId}/transfers`, {
        headers: {
          Authorization: `Basic ${auth}`,
        },
      });
      const transfers = await response.json();
      const transferId = transfers.items?.[0]?.id;

      await ctx.runMutation(internal.payments.markAsFunded, {
        razorpayOrderId: orderId,
        razorpayPaymentId: paymentId,
        razorpayTransferId: transferId,
        // The captured amount/currency is verified against the server-created
        // payment row before the order is activated.
        amount:
          typeof event.payload.payment.entity.amount === "number"
            ? event.payload.payment.entity.amount
            : undefined,
        currency:
          typeof event.payload.payment.entity.currency === "string"
            ? event.payload.payment.entity.currency
            : undefined,
      });
    }

    if (event.event === "payment.failed") {
      const entity = event.payload?.payment?.entity;
      if (entity?.order_id) {
        await ctx.runMutation(internal.payments.markAsFailed, {
          razorpayOrderId: entity.order_id,
          razorpayPaymentId:
            typeof entity.id === "string" ? entity.id : undefined,
          reason:
            typeof entity.error_description === "string"
              ? entity.error_description
              : undefined,
        });
      }
    }

    // Refunds and transfers may also be started from the Razorpay dashboard.
    // Mapping them onto the local ledger keeps the app from believing money is
    // still held in escrow when it has already moved.
    if (
      event.event === "refund.created" ||
      event.event === "refund.processed" ||
      event.event === "refund.failed"
    ) {
      const entity = event.payload?.refund?.entity;
      const providerPaymentId =
        typeof entity?.payment_id === "string" ? entity.payment_id : null;

      if (event.event === "refund.failed") {
        await ctx.scheduler.runAfter(0, internal.email.sendAdminAlert, {
          subject: "Razorpay refund failed",
          summary: `Refund ${entity?.id ?? "(unknown)"} failed for Razorpay payment ${providerPaymentId ?? "(unknown)"}.`,
          details: "Check the payment in Razorpay and retry the settlement if appropriate.",
        });
      } else if (providerPaymentId) {
        const outcome = await ctx.runMutation(
          internal.payments.applyProviderRefund,
          {
            razorpayPaymentId: providerPaymentId,
            refundId: typeof entity.id === "string" ? entity.id : undefined,
            refundedAmount: Math.round(
              (typeof entity.amount === "number" ? entity.amount : 0) / 100
            ),
          }
        );

        if (outcome === "conflict") {
          await ctx.scheduler.runAfter(0, internal.email.sendAdminAlert, {
            subject: "Refund conflicts with a settled payout",
            summary: `A refund for Razorpay payment ${providerPaymentId} arrived after the payment was released or split.`,
            details: "Reconcile the refund against the transfer in Razorpay; the local ledger was left unchanged.",
          });
        }
      }
    }

    if (
      event.event === "transfer.processed" ||
      event.event === "transfer.failed" ||
      event.event === "transfer.reversed"
    ) {
      const entity = event.payload?.transfer?.entity;
      const providerPaymentId =
        typeof entity?.source === "string"
          ? entity.source
          : typeof entity?.payment_id === "string"
            ? entity.payment_id
            : null;

      if (providerPaymentId) {
        const payment = await ctx.runQuery(
          internal.payments.getPaymentByRazorpayPaymentId,
          { razorpayPaymentId: providerPaymentId }
        );

        if (payment && event.event === "transfer.processed") {
          if (payment.status === "releasing") {
            await ctx.runMutation(internal.payments.markAsReleased, {
              paymentId: payment._id,
              razorpayTransferId:
                typeof entity.id === "string" ? entity.id : undefined,
            });
          }
        } else if (payment && payment.status === "releasing") {
          // The payout never landed: release the claim so it can be retried.
          await ctx.runMutation(internal.payments.revertEscrowClaim, {
            paymentId: payment._id,
            from: "releasing",
          });
          await ctx.scheduler.runAfter(0, internal.email.sendAdminAlert, {
            subject: "Razorpay transfer failed",
            summary: `Transfer for Razorpay payment ${providerPaymentId} ${event.event === "transfer.reversed" ? "was reversed" : "failed"}.`,
            details: `Payment ${payment._id} was returned to "funded" so the payout can be retried.`,
          });
        } else if (payment && payment.status === "released") {
          await ctx.scheduler.runAfter(0, internal.email.sendAdminAlert, {
            subject: "Transfer reversed after release",
            summary: `Transfer for Razorpay payment ${providerPaymentId} was reversed after the payment was marked released.`,
            details: `Payment ${payment._id} needs manual reconciliation in Razorpay.`,
          });
        }
      }
    }

    if (event.event === "account.activated") {
      const accountId = event.payload?.account?.entity?.id;
      if (!accountId) {
        console.warn("[Webhook] account.activated event missing account id.");
      } else {
        await ctx.runMutation(internal.payments.markFreelancerPayoutReady, {
          razorpayAccountId: accountId,
        });
      }
    }

    // Return a 200 response to acknowledge receipt of the event
    return new Response(null, { status: 200 });
  } catch (err) {
    console.error("Error processing Razorpay webhook:", err);
    sentry.captureException(err);

    // Processing failed after the event was claimed. Release the claim so the
    // retry Razorpay sends (because of this 500) is not skipped as a duplicate.
    if (claimedEventId) {
      try {
        await ctx.runMutation(internal.payments.releaseRazorpayWebhookEvent, {
          eventId: claimedEventId,
        });
      } catch (releaseErr) {
        console.error(
          "[Webhook] Failed to release event claim; manual reconciliation required:",
          claimedEventId,
          releaseErr
        );
      }
    }

    return new Response("Internal Server Error", { status: 500 });
  }
});
