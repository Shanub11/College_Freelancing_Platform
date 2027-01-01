import { v } from "convex/values";
import { query, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireAdmin } from "./adminHelpers";
import { isPaymentsEnabled as paymentsEnabledFlag } from "./lib/paymentsGate";
import {
  canTransitionOrder,
  isFinalOrderStatus,
  transitionOrder,
} from "./lib/orderState";

/**
 * Public UI flag: false unless PAYMENTS_ENABLED is exactly "true". The UI
 * uses this to show the launch notice and disable payment buttons.
 */
export const isPaymentsEnabled = query({
  args: {},
  returns: v.boolean(),
  handler: async () => paymentsEnabledFlag(),
});

export const claimRazorpayWebhookEvent = internalMutation({
  args: {
    eventId: v.string(),
    eventType: v.string(),
  },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const existingEvent = await ctx.db
      .query("razorpayWebhookEvents")
      .withIndex("by_eventId", (q) => q.eq("eventId", args.eventId))
      .unique();

    if (existingEvent) {
      console.log(
        `[Webhook] Duplicate Razorpay event ${args.eventId} (${args.eventType}). Skipping.`
      );
      return false;
    }

    await ctx.db.insert("razorpayWebhookEvents", {
      eventId: args.eventId,
      eventType: args.eventType,
      processedAt: Date.now(),
    });

    return true;
  },
});

/**
 * INTERNAL: Releases a claim when webhook processing failed after the claim.
 *
 * Without this, a failure leaves the event marked as processed: Razorpay's
 * retry would be ignored as a duplicate and the payment would never settle.
 */
export const releaseRazorpayWebhookEvent = internalMutation({
  args: { eventId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("razorpayWebhookEvents")
      .withIndex("by_eventId", (q) => q.eq("eventId", args.eventId))
      .unique();

    if (existing) {
      await ctx.db.delete(existing._id);
    }

    return null;
  },
});

/**
 * INTERNAL: Marks a payment as funded.
 * Called by the Razorpay webhook handler after a successful capture.
 */
export const markAsFunded = internalMutation({
  args: {
    razorpayOrderId: v.string(),
    razorpayPaymentId: v.optional(v.string()),
    razorpayTransferId: v.optional(v.string()),
    // Amount in paise and currency from the provider webhook, checked against
    // the server-created payment row before any money is treated as escrow.
    amount: v.optional(v.number()),
    currency: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payment = await ctx.db
      .query("payments")
      .withIndex("by_razorpayOrderId", (q) =>
        q.eq("razorpayOrderId", args.razorpayOrderId)
      )
      .unique();

    if (!payment) {
      // Log but do not throw — Razorpay may send webhooks for orders
      // created outside this system or before our DB record was created.
      console.warn(
        `[Webhook] Payment not found for Razorpay Order ID: ${args.razorpayOrderId}. Skipping.`
      );
      return null;
    }

    // IDEMPOTENCY CHECK: If the payment has already moved on, this is a
    // duplicate webhook. Do nothing and return success so Razorpay stops
    // retrying — including when the money was already released or refunded.
    if (
      payment.status === "funded" ||
      payment.status === "releasing" ||
      payment.status === "released" ||
      payment.status === "refunding" ||
      payment.status === "refunded" ||
      payment.status === "partially_settled" ||
      payment.status === "partially_refunded"
    ) {
      console.log(
        `[Webhook] Payment ${payment._id} already has status "${payment.status}". ` +
        `Duplicate webhook for Razorpay Order ID: ${args.razorpayOrderId}. Skipping.`
      );
      return null;
    }

    // Only process if currently awaiting payment (a `failed` attempt can still
    // be captured if the provider eventually confirms it).
    if (payment.status !== "pending" && payment.status !== "failed") {
      console.warn(
        `[Webhook] Payment ${payment._id} has unexpected status "${String(payment.status)}" ` +
        `for Razorpay Order ID: ${args.razorpayOrderId}. Skipping.`
      );
      return null;
    }

    const order = await ctx.db.get(payment.orderId);
    if (!order) {
      console.warn(
        `[Webhook] Order ${payment.orderId} for payment ${payment._id} no longer exists. Skipping.`
      );
      return null;
    }

    // Never treat money as escrow for a different amount than the order:
    // the price is server-controlled and must match the captured payment.
    if (args.amount !== undefined && args.amount !== Math.round(payment.amount * 100)) {
      console.error(
        `[Webhook] Amount mismatch for payment ${payment._id}: captured ${args.amount} paise, expected ${Math.round(payment.amount * 100)}.`
      );
      // Alert once per payment, even if the same capture is retried by a
      // webhook redelivery or the reconciliation job.
      if (payment.mismatchAlertedAt === undefined) {
        try {
          await ctx.scheduler.runAfter(0, internal.email.sendAdminAlert, {
            subject: "Payment amount mismatch",
            summary: `Razorpay captured ${args.amount} paise for order ${order._id} but the payment row expects ${Math.round(payment.amount * 100)} paise.`,
            details: `Razorpay payment ${args.razorpayPaymentId ?? "(unknown)"}. The order was NOT activated.`,
          });
          await ctx.db.patch(payment._id, { mismatchAlertedAt: Date.now() });
        } catch (error) {
          console.error("[Webhook] could not alert on amount mismatch:", error);
        }
      } else {
        console.log(
          `[Webhook] Amount mismatch for payment ${payment._id} was already alerted.`
        );
      }
      return null;
    }
    if (args.currency !== undefined && args.currency.toUpperCase() !== "INR") {
      console.error(`[Webhook] Unexpected currency ${args.currency} for payment ${payment._id}.`);
      return null;
    }

    // A second capture for the same order (two checkouts completed, or a slow
    // payment arriving after the order left pending_payment) must not be kept:
    // refund it instead of leaving the client charged with no escrow.
    const siblingPayments = await ctx.db
      .query("payments")
      .withIndex("by_orderId", (q) => q.eq("orderId", payment.orderId))
      .collect();
    const alreadyApplied = siblingPayments.find(
      (row) =>
        row._id !== payment._id &&
        (row.status === "funded" ||
          row.status === "releasing" ||
          row.status === "released" ||
          row.status === "refunding" ||
          row.status === "partially_settled")
    );
    const orderStillPayable =
      !order.deletedAt && order.status === "pending_payment";

    if (alreadyApplied || !orderStillPayable) {
      // Flag first so no release/refund path can touch this row meanwhile.
      await ctx.db.patch(payment._id, {
        status: "refunding",
        razorpayPaymentId: args.razorpayPaymentId,
        statusUpdatedAt: Date.now(),
        settlementIntent: "unapplied_capture",
        pendingRefundedAmount: payment.amount,
      });
      await ctx.scheduler.runAfter(0, internal.paymentActions.refundUnappliedCapture, {
        paymentId: payment._id,
        reason: alreadyApplied
          ? "duplicate_capture"
          : `order_status_${order.status}`,
      });
      try {
        await ctx.scheduler.runAfter(0, internal.email.sendAdminAlert, {
          subject: alreadyApplied
            ? "Duplicate payment captured — refunding"
            : "Payment captured for a closed order — refunding",
          summary: `Payment ${payment._id} for order ${order._id} (${order.status}) will be refunded.`,
          details: `Razorpay payment ${args.razorpayPaymentId ?? "(unknown)"}. No escrow was created.`,
        });
      } catch (error) {
        console.error("[Webhook] could not alert on unapplied capture:", error);
      }
      return null;
    }

    // Mark payment as funded
    await ctx.db.patch(payment._id, {
      status: "funded",
      razorpayPaymentId: args.razorpayPaymentId,
      razorpayTransferId: args.razorpayTransferId,
      statusUpdatedAt: Date.now(),
      settlementIntent: undefined,
    });

    // Update order status. The delivery deadline starts when the money is
    // actually captured — until now no order ever had a deadline, so late
    // delivery, on-time bonuses and late cancellation could never trigger.
    // A webhook must never throw because of a disallowed move: log and leave
    // the status unchanged so Razorpay does not keep retrying.
    if (canTransitionOrder(order.status, "active", "webhook")) {
      try {
        await transitionOrder(ctx, order, "active", "webhook");
        if (!order.deadline) {
          await ctx.db.patch(payment.orderId, {
            deadline:
              Date.now() + Math.max(1, order.deliveryTime) * 24 * 60 * 60 * 1000,
          });
        }
      } catch (error) {
        console.error(`[Webhook] Could not activate order ${order._id}:`, error);
      }
    } else {
      console.warn(
        `[Webhook] Order ${order._id} is "${order.status}"; leaving status unchanged.`
      );
    }

    // Tell the freelancer they can start working.
    if (order) {
      await ctx.db.insert("notifications", {
        userId: order.freelancerId,
        type: "payment_received",
        message: `Payment confirmed for "${order.title}". You can start working now.`,
        isRead: false,
        link: "/dashboard?tab=orders",
      });
    }

    if (order && order.projectId) {
      // Update the project status to in_progress
      await ctx.db.patch(order.projectId, {
        status: "in_progress",
        selectedFreelancer: order.freelancerId,
      });

      // Mark the winning proposal as accepted now that payment is confirmed
      const winningProposal = await ctx.db
        .query("proposals")
        .withIndex("by_project_and_freelancer", (q) =>
          q.eq("projectId", order.projectId!).eq("freelancerId", order.freelancerId)
        )
        .first();

      if (winningProposal) {
        await ctx.db.patch(winningProposal._id, { status: "accepted" });
      }

      // Reject other proposals for the same project now that payment is confirmed
      const otherProposals = await ctx.db
        .query("proposals")
        .withIndex("by_projectId", (q) => q.eq("projectId", order.projectId!))
        .filter((q) => q.neq(q.field("freelancerId"), order.freelancerId))
        .collect();

      for (const proposal of otherProposals) {
        await ctx.db.patch(proposal._id, { status: "rejected" });
      }
    }

    // Send email notification to the freelancer that payment is confirmed
    if (order) {
      const freelancerUser = await ctx.db.get(order.freelancerId);
      const clientProfile = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", order.clientId))
        .unique();

      if (freelancerUser?.email) {
        const freelancerProfile = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", order.freelancerId))
          .unique();

        await ctx.scheduler.runAfter(
          0,
          internal.email.sendPaymentReceivedEmail,
          {
            toEmail: freelancerUser.email,
            toName: freelancerProfile
              ? `${freelancerProfile.firstName} ${freelancerProfile.lastName}`
              : freelancerUser.email,
            orderTitle: order.title,
            amount: payment.amount,
            clientName: clientProfile
              ? `${clientProfile.firstName} ${clientProfile.lastName}`
              : "Your client",
          }
        );
      }
    }

    console.log(
      `[Webhook] Successfully funded payment ${payment._id} ` +
      `for Razorpay Order ID: ${args.razorpayOrderId}`
    );

    return null;
  },
});

// --- Internal Helpers ---

export const getOrderAndFreelancer = internalQuery({
  args: { orderId: v.id("orders") },
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);
    if (!order) throw new Error("Order not found");

    const freelancerProfile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", order.freelancerId))
      .unique();

    return { order, freelancerProfile };
  },
});

export const createPaymentRecord = internalMutation({
  args: {
    orderId: v.id("orders"),
    razorpayOrderId: v.string(),
    amount: v.number(),
  },
  handler: async (ctx, args) => {
    // Defence in depth: the action already refuses, but a second payment row
    // for an order that is funded/settling would create an unrefunded charge.
    const existing = await ctx.db
      .query("payments")
      .withIndex("by_orderId", (q) => q.eq("orderId", args.orderId))
      .collect();
    if (existing.some((row) => row.status !== "pending" && row.status !== "failed")) {
      throw new Error("This order already has a payment that is being processed.");
    }

    await ctx.db.insert("payments", {
      orderId: args.orderId,
      status: "pending",
      razorpayOrderId: args.razorpayOrderId,
      amount: args.amount,
    });
  },
});

export const saveFreelancerAccountId = internalMutation({
  args: { userId: v.id("users"), razorpayAccountId: v.string() },
  handler: async (ctx, args) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();

    if (profile) {
      await ctx.db.patch(profile._id, {
        razorpayAccountId: args.razorpayAccountId,
        isPayoutReady: false,
        payoutOnboardingStatus: "pending",
      });
    }
  },
});

export const getFreelancerPayoutProfile = internalQuery({
  args: { userId: v.id("users") },
  handler: async (ctx, args) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    const user = await ctx.db.get(args.userId);

    return { profile, user };
  },
});

export const saveFreelancerPayoutOnboarding = internalMutation({
  args: {
    userId: v.id("users"),
    accountHolderName: v.string(),
    ifsc: v.string(),
    accountNumberLast4: v.string(),
    razorpayAccountId: v.optional(v.string()),
    razorpayStakeholderId: v.optional(v.string()),
    razorpayProductId: v.optional(v.string()),
    status: v.union(
      v.literal("not_started"),
      v.literal("pending"),
      v.literal("activated"),
      v.literal("failed")
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();

    if (!profile) throw new Error("Profile not found");
    if (profile.userType !== "freelancer") {
      throw new Error("Only freelancers can configure payout details");
    }

    await ctx.db.patch(profile._id, {
      bankAccountHolderName: args.accountHolderName,
      bankIfsc: args.ifsc,
      bankAccountLast4: args.accountNumberLast4,
      bankDetailsUpdatedAt: Date.now(),
      razorpayAccountId: args.razorpayAccountId,
      razorpayStakeholderId: args.razorpayStakeholderId,
      razorpayProductId: args.razorpayProductId,
      isPayoutReady: args.status === "activated",
      payoutOnboardingStatus: args.status,
    });

    await ctx.db.insert("activityLogs", {
      action: "Payout Onboarding Updated",
      details: `Route payout onboarding status set to ${args.status} for ${profile.firstName} ${profile.lastName}`,
      userId: args.userId,
      timestamp: Date.now(),
      relatedId: profile._id,
    });

    return null;
  },
});

/**
 * Authoritative status update used by the refresh action. Only server-fetched
 * Razorpay status reaches this mutation; no client-supplied flag is accepted.
 */
export const setFreelancerPayoutStatus = internalMutation({
  args: {
    userId: v.id("users"),
    status: v.union(
      v.literal("not_started"),
      v.literal("pending"),
      v.literal("activated"),
      v.literal("failed")
    ),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (!profile || profile.userType !== "freelancer") return null;

    const isPayoutReady = args.status === "activated";
    if (
      profile.payoutOnboardingStatus === args.status &&
      profile.isPayoutReady === isPayoutReady
    ) {
      return null;
    }

    await ctx.db.patch(profile._id, {
      isPayoutReady,
      payoutOnboardingStatus: args.status,
    });

    await ctx.db.insert("activityLogs", {
      action: "Payout Status Refreshed",
      details: `Razorpay payout status re-checked: ${args.status}`,
      userId: args.userId,
      timestamp: Date.now(),
      relatedId: profile._id,
    });
    return null;
  },
});

export const markFreelancerPayoutReady = internalMutation({
  args: { razorpayAccountId: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_razorpayAccountId", (q) =>
        q.eq("razorpayAccountId", args.razorpayAccountId)
      )
      .unique();

    if (!profile) {
      console.warn(
        `[Webhook] No freelancer profile found for Razorpay account ${args.razorpayAccountId}`
      );
      return null;
    }

    await ctx.db.patch(profile._id, {
      isPayoutReady: true,
      payoutOnboardingStatus: "activated",
    });

    await ctx.db.insert("activityLogs", {
      action: "Payout Account Activated",
      details: `Razorpay Route account activated for ${profile.firstName} ${profile.lastName}`,
      userId: profile.userId,
      timestamp: Date.now(),
      relatedId: profile._id,
    });

    return null;
  },
});

export const getPayment = internalQuery({
  args: { paymentId: v.id("payments") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.paymentId);
  },
});

export const listPaymentsForOrder = internalQuery({
  args: { orderId: v.id("orders") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("payments")
      .withIndex("by_orderId", (q) => q.eq("orderId", args.orderId))
      .collect();
  },
});

/**
 * The settlement path must always see the payment that actually holds the
 * money. A client can retry checkout several times, leaving one `pending` row
 * per attempt; returning an arbitrary row (the old `.first()`) could make a
 * release or refund fail on an abandoned checkout while a funded row exists.
 */
export const getPaymentByOrderId = internalQuery({
  args: { orderId: v.id("orders") },
  handler: async (ctx, args) => {
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_orderId", (q) => q.eq("orderId", args.orderId))
      .collect();

    if (payments.length === 0) return null;

    const rank = (status: string): number => {
      switch (status) {
        case "funded":
          return 0;
        case "releasing":
        case "refunding":
          return 1;
        case "released":
        case "partially_settled":
          return 2;
        case "refunded":
        case "partially_refunded":
          return 3;
        case "failed":
          return 5;
        default:
          return 4; // pending
      }
    };

    return [...payments].sort(
      (a, b) => rank(a.status) - rank(b.status) || b._creationTime - a._creationTime
    )[0];
  },
});

/**
 * ESCROW RELEASE: single-claim state machine.
 *
 * `funded -> releasing -> released`. The claim is one mutation, so two
 * concurrent completion paths (client click + auto-complete timer, or two
 * admins resolving the same order) cannot both run a Razorpay transfer: the
 * loser sees `releasing` and does not call Razorpay. A failed transfer calls
 * `revertEscrowClaim` so the release can be retried; a crash after the
 * transfer leaves the row in `releasing`, which *blocks* a second payout and
 * needs a human to reconcile — the safe direction for money.
 *
 * The refund path uses the same protocol with `refunding`.
 */
export const claimEscrowRelease = internalMutation({
  args: { paymentId: v.id("payments") },
  returns: v.object({ claimed: v.boolean(), reason: v.optional(v.string()) }),
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    if (!payment) return { claimed: false, reason: "not_found" };
    if (payment.status === "released") {
      return { claimed: false, reason: "already_released" };
    }
    if (payment.status === "releasing") {
      return { claimed: false, reason: "release_in_progress" };
    }
    if (payment.status !== "funded") {
      return { claimed: false, reason: `not_funded:${payment.status}` };
    }

    await ctx.db.patch(args.paymentId, {
      status: "releasing",
      statusUpdatedAt: Date.now(),
      settlementIntent: "release",
      pendingRefundedAmount: undefined,
      pendingReleasedAmount: undefined,
    });
    return { claimed: true };
  },
});

export const claimEscrowRefund = internalMutation({
  args: {
    paymentId: v.id("payments"),
    // What the caller is about to do, stored so a stuck row can be reconciled.
    intent: v.optional(
      v.union(
        v.literal("refund"),
        v.literal("partial"),
        v.literal("unapplied_capture")
      )
    ),
    refundedAmount: v.optional(v.number()),
    releasedAmount: v.optional(v.number()),
  },
  returns: v.object({ claimed: v.boolean(), reason: v.optional(v.string()) }),
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    if (!payment) return { claimed: false, reason: "not_found" };
    if (payment.status === "refunded") {
      return { claimed: false, reason: "already_refunded" };
    }
    if (payment.status === "refunding") {
      return { claimed: false, reason: "refund_in_progress" };
    }
    if (payment.status !== "funded") {
      return { claimed: false, reason: `not_funded:${payment.status}` };
    }

    await ctx.db.patch(args.paymentId, {
      status: "refunding",
      statusUpdatedAt: Date.now(),
      settlementIntent: args.intent ?? "refund",
      pendingRefundedAmount: args.refundedAmount,
      pendingReleasedAmount: args.releasedAmount,
    });
    return { claimed: true };
  },
});

/**
 * Releases a claim after a definite provider failure (so a retry is possible).
 * Only the matching in-flight state is reverted, so a successful settle is
 * never undone by a late error handler.
 */
export const revertEscrowClaim = internalMutation({
  args: {
    paymentId: v.id("payments"),
    from: v.union(v.literal("releasing"), v.literal("refunding")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    if (payment && payment.status === args.from) {
      await ctx.db.patch(args.paymentId, {
        status: "funded",
        statusUpdatedAt: Date.now(),
        settlementIntent: undefined,
        pendingRefundedAmount: undefined,
        pendingReleasedAmount: undefined,
      });
    }
    return null;
  },
});

export const markAsReleased = internalMutation({
  args: {
    paymentId: v.id("payments"),
    razorpayTransferId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    if (!payment) throw new Error("Payment not found");
    // Idempotent: a duplicate settle must not rewrite a refunded payment.
    if (payment.status === "released") return null;
    if (payment.status !== "releasing" && payment.status !== "funded") {
      throw new Error(
        `Cannot mark payment as released from status "${payment.status}".`
      );
    }
    await ctx.db.patch(args.paymentId, {
      status: "released",
      razorpayTransferId: args.razorpayTransferId ?? payment.razorpayTransferId,
      statusUpdatedAt: Date.now(),
      settlementIntent: undefined,
      pendingRefundedAmount: undefined,
      pendingReleasedAmount: undefined,
    });

    // Payment-state notification lives here, not in each caller, so every path
    // (client release button, normal completion, auto-complete, dispute and
    // admin resolution) produces exactly one row for the freelancer and none
    // for the client who triggered it. The idempotent early return above stops
    // a duplicate settle from adding a second row.
    const order = await ctx.db.get(payment.orderId);
    if (order) {
      await ctx.db.insert("notifications", {
        userId: order.freelancerId,
        type: "funds_released",
        message: `Payment for "${order.title}" has been released to your payout account.`,
        isRead: false,
        link: "/dashboard?tab=earnings",
      });

      const freelancer = await ctx.db.get(order.freelancerId);
      if (freelancer?.email) {
        const freelancerProfile = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", order.freelancerId))
          .unique();
        await ctx.scheduler.runAfter(0, internal.email.sendPaymentReleasedEmail, {
          toEmail: freelancer.email,
          toName: freelancerProfile
            ? `${freelancerProfile.firstName} ${freelancerProfile.lastName}`
            : freelancer.email,
          orderTitle: order.title,
          amount: payment.amount,
        });
      }
    }

    return null;
  },
});

export const markAsRefunded = internalMutation({
  args: {
    paymentId: v.id("payments"),
    razorpayRefundId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    if (!payment) throw new Error("Payment not found");
    if (payment.status === "refunded") return null;
    if (payment.status !== "refunding" && payment.status !== "funded") {
      throw new Error(
        `Cannot mark payment as refunded from status "${payment.status}".`
      );
    }
    await ctx.db.patch(args.paymentId, {
      status: "refunded",
      razorpayRefundId: args.razorpayRefundId,
      statusUpdatedAt: Date.now(),
      settlementIntent: undefined,
      pendingRefundedAmount: undefined,
      pendingReleasedAmount: undefined,
    });

    // The refund recipient (the client) is the only person told about the
    // money movement. Only the amount and order title are included — never
    // bank details, PAN or other KYC data.
    const order = await ctx.db.get(payment.orderId);
    if (order) {
      await ctx.db.insert("notifications", {
        userId: order.clientId,
        type: "refund_processed",
        message: `₹${payment.amount.toLocaleString(
          "en-IN"
        )} for "${order.title}" has been refunded to your original payment method.`,
        isRead: false,
        link: "/dashboard?tab=orders",
      });
    }

    return null;
  },
});

/**
 * Records a dispute settled across both sides: `refundedAmount` rupees went
 * back to the client and `releasedAmount` rupees were transferred to the
 * freelancer. The action that performs both Razorpay calls claims the payment
 * through `claimEscrowRefund` first (funded -> refunding), so this mutation
 * only ever accepts the in-flight state or the finished one.
 */
export const markAsPartiallySettled = internalMutation({
  args: {
    paymentId: v.id("payments"),
    refundedAmount: v.number(),
    releasedAmount: v.number(),
    razorpayRefundId: v.optional(v.string()),
    razorpayTransferId: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    if (!payment) throw new Error("Payment not found");
    // Idempotent: a duplicate settle must not add a second notification pair.
    if (payment.status === "partially_settled") return null;
    if (payment.status !== "refunding") {
      throw new Error(
        `Cannot mark payment as partially settled from status "${payment.status}".`
      );
    }

    await ctx.db.patch(args.paymentId, {
      status: "partially_settled",
      refundedAmount: args.refundedAmount,
      releasedAmount: args.releasedAmount,
      razorpayRefundId: args.razorpayRefundId,
      razorpayTransferId: args.razorpayTransferId,
      statusUpdatedAt: Date.now(),
      settlementIntent: undefined,
      pendingRefundedAmount: undefined,
      pendingReleasedAmount: undefined,
    });

    const order = await ctx.db.get(payment.orderId);
    if (order) {
      await ctx.db.insert("notifications", {
        userId: order.clientId,
        type: "refund_processed",
        message: `₹${args.refundedAmount.toLocaleString(
          "en-IN"
        )} for "${order.title}" has been refunded to your original payment method as part of the dispute settlement.`,
        isRead: false,
        link: "/dashboard?tab=orders",
      });
      await ctx.db.insert("notifications", {
        userId: order.freelancerId,
        type: "funds_released",
        message: `₹${args.releasedAmount.toLocaleString(
          "en-IN"
        )} for "${order.title}" has been released to your payout account as part of the dispute settlement.`,
        isRead: false,
        link: "/dashboard?tab=earnings",
      });
    }

    return null;
  },
});

export const getPaymentByRazorpayPaymentId = internalQuery({
  args: { razorpayPaymentId: v.string() },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("payments")
      .withIndex("by_razorpayPaymentId", (q) =>
        q.eq("razorpayPaymentId", args.razorpayPaymentId)
      )
      .first();
  },
});

/**
 * `payment.failed`: the attempt produced no money. Recording the failure lets
 * the client see it and start a fresh checkout, which `createRazorpayOrder`
 * permits again because `failed` rows do not block a retry.
 */
export const markAsFailed = internalMutation({
  args: {
    razorpayOrderId: v.string(),
    razorpayPaymentId: v.optional(v.string()),
    reason: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payment = await ctx.db
      .query("payments")
      .withIndex("by_razorpayOrderId", (q) =>
        q.eq("razorpayOrderId", args.razorpayOrderId)
      )
      .unique();

    // Only a still-unpaid attempt may be marked failed. A late failure event
    // must never overwrite a capture or a settlement.
    if (!payment || payment.status !== "pending") return null;

    await ctx.db.patch(payment._id, {
      status: "failed",
      razorpayPaymentId: args.razorpayPaymentId ?? payment.razorpayPaymentId,
      statusUpdatedAt: Date.now(),
      settlementIntent: undefined,
    });

    const order = await ctx.db.get(payment.orderId);
    if (order) {
      await ctx.db.insert("notifications", {
        userId: order.clientId,
        type: "payment_failed",
        message: `Your payment attempt for "${order.title}" failed. Nothing was charged — you can try again.`,
        isRead: false,
        link: "/dashboard?tab=orders",
      });
    }
    return null;
  },
});

/**
 * Applies a refund that was created outside this app (Razorpay dashboard,
 * support tooling) to the local ledger. Full refunds close the order; partial
 * refunds mark that no escrow remains without pretending the rest was paid out.
 * Returns an outcome string so the webhook can log/alert on conflicts.
 */
export const applyProviderRefund = internalMutation({
  args: {
    razorpayPaymentId: v.string(),
    refundId: v.optional(v.string()),
    refundedAmount: v.number(),
  },
  returns: v.string(),
  handler: async (ctx, args) => {
    const payment = await ctx.db
      .query("payments")
      .withIndex("by_razorpayPaymentId", (q) =>
        q.eq("razorpayPaymentId", args.razorpayPaymentId)
      )
      .first();

    if (!payment) return "not_found";

    // A partial split settlement owns its refund leg; let the in-flight action
    // record both amounts instead of overwriting the state here.
    if (payment.status === "refunding" && payment.settlementIntent === "partial") {
      return "in_flight";
    }

    // A provider refund can arrive as more than one event type
    // (`refund.created`, `refund.processed`). Count the same refund id once.
    const recordedRefundIds = payment.providerRefundIds ?? [];
    if (
      args.refundId !== undefined &&
      (args.refundId === payment.razorpayRefundId ||
        recordedRefundIds.includes(args.refundId))
    ) {
      return "already";
    }

    // Money already left to the freelancer: a provider refund here has to be
    // reconciled by a human, not by rewriting the ledger. This applies to
    // partial refunds too.
    if (
      payment.status === "releasing" ||
      payment.status === "released" ||
      payment.status === "partially_settled"
    ) {
      return "conflict";
    }

    if (payment.status === "refunded") return "already";

    const refundedAmount = Math.round(args.refundedAmount);
    if (!Number.isFinite(refundedAmount) || refundedAmount <= 0) return "ignored";

    const order = await ctx.db.get(payment.orderId);
    const previousRefunded =
      payment.status === "partially_refunded" ? (payment.refundedAmount ?? 0) : 0;
    const totalRefunded = previousRefunded + refundedAmount;
    const providerRefundIds =
      args.refundId !== undefined && !recordedRefundIds.includes(args.refundId)
        ? [...recordedRefundIds, args.refundId]
        : recordedRefundIds;
    const nextRefundId = args.refundId ?? payment.razorpayRefundId;

    if (totalRefunded >= payment.amount) {
      await ctx.db.patch(payment._id, {
        status: "refunded",
        razorpayRefundId: nextRefundId,
        providerRefundIds,
        refundedAmount: totalRefunded,
        statusUpdatedAt: Date.now(),
        settlementIntent: undefined,
        pendingRefundedAmount: undefined,
        pendingReleasedAmount: undefined,
      });

      if (order) {
        if (order.status !== "completed" && order.status !== "cancelled") {
          if (canTransitionOrder(order.status, "cancelled", "webhook")) {
            try {
              await transitionOrder(ctx, order, "cancelled", "webhook");
              if (order.projectId) {
                await ctx.db.patch(order.projectId, { status: "cancelled" });
              }
            } catch (error) {
              console.error(`[Webhook] Could not cancel order ${order._id}:`, error);
            }
          } else {
            console.warn(
              `[Webhook] Refund applied but order ${order._id} cannot move from ` +
                `"${order.status}" to "cancelled"; leaving status unchanged.`
            );
          }
        }
        await ctx.db.insert("notifications", {
          userId: order.clientId,
          type: "refund_processed",
          message: `₹${payment.amount.toLocaleString(
            "en-IN"
          )} for "${order.title}" has been refunded to your original payment method.`,
          isRead: false,
          link: "/dashboard?tab=orders",
        });
      }
      return "full";
    }

    await ctx.db.patch(payment._id, {
      status: "partially_refunded",
      refundedAmount: totalRefunded,
      razorpayRefundId: nextRefundId,
      providerRefundIds,
      statusUpdatedAt: Date.now(),
      settlementIntent: undefined,
      pendingRefundedAmount: undefined,
      pendingReleasedAmount: undefined,
    });

    if (order) {
      await ctx.db.insert("notifications", {
        userId: order.clientId,
        type: "refund_processed",
        message: `₹${refundedAmount.toLocaleString(
          "en-IN"
        )} for "${order.title}" has been refunded to your original payment method.`,
        isRead: false,
        link: "/dashboard?tab=orders",
      });
    }
    return "partial";
  },
});

/**
 * Old `pending` and `failed` payments for the scheduled reconciliation job.
 * Only rows created long enough ago to be sure the checkout is abandoned are
 * returned, so a payment still in progress is never raced. Never-checked rows
 * come first, then the longest-unchecked ones; the index also breaks ties by
 * creation time, so the oldest work is never starved.
 */
export const listStalePendingPayments = internalQuery({
  args: { olderThanMinutes: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const thresholdMs = Math.max(1, args.olderThanMinutes ?? 15) * 60 * 1000;
    const cutoff = Date.now() - thresholdMs;
    const perStatusLimit = 200;

    const [pending, failed] = await Promise.all([
      ctx.db
        .query("payments")
        .withIndex("by_status_lastReconciledAt", (q) =>
          q.eq("status", "pending")
        )
        .order("asc")
        .take(perStatusLimit),
      ctx.db
        .query("payments")
        .withIndex("by_status_lastReconciledAt", (q) =>
          q.eq("status", "failed")
        )
        .order("asc")
        .take(perStatusLimit),
    ]);

    return [...pending, ...failed]
      .filter(
        (payment) => !payment.deletedAt && payment._creationTime <= cutoff
      )
      .sort((a, b) => {
        const aLast = a.lastReconciledAt ?? -Infinity;
        const bLast = b.lastReconciledAt ?? -Infinity;
        if (aLast !== bLast) return aLast - bLast;
        return a._creationTime - b._creationTime;
      })
      .slice(0, perStatusLimit);
  },
});

/** Records that the scheduled reconciliation job handled a payment row. */
export const markPaymentReconciled = internalMutation({
  args: { paymentId: v.id("payments") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payment = await ctx.db.get(args.paymentId);
    if (!payment) return null;
    await ctx.db.patch(args.paymentId, { lastReconciledAt: Date.now() });
    return null;
  },
});

/**
 * Admin tooling: payments that need a human look. This covers claimed releases
 * and refunds that never reached a terminal state, final orders whose escrow is
 * still `funded`, and non-final orders left `partially_refunded`. It is a
 * read-only list; no money moves from this query.
 */
export const getStuckPayments = query({
  args: { olderThanMinutes: v.optional(v.number()) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const thresholdMs =
      Math.max(1, args.olderThanMinutes ?? 10) * 60 * 1000;
    const cutoff = Date.now() - thresholdMs;

    const [releasing, refunding, funded, partiallyRefunded] =
      await Promise.all([
        ctx.db
          .query("payments")
          .withIndex("by_status", (q) => q.eq("status", "releasing"))
          .take(100),
        ctx.db
          .query("payments")
          .withIndex("by_status", (q) => q.eq("status", "refunding"))
          .take(100),
        ctx.db
          .query("payments")
          .withIndex("by_status", (q) => q.eq("status", "funded"))
          .take(200),
        ctx.db
          .query("payments")
          .withIndex("by_status", (q) => q.eq("status", "partially_refunded"))
          .take(200),
      ]);

    const inFlight = [...releasing, ...refunding].filter(
      (payment) =>
        (payment.statusUpdatedAt ?? payment._creationTime) <= cutoff
    );

    const fundedOnFinalOrders = [];
    for (const payment of funded) {
      const order = await ctx.db.get(payment.orderId);
      if (order && isFinalOrderStatus(order.status)) {
        fundedOnFinalOrders.push(payment);
      }
    }

    const partialOnOpenOrders = [];
    for (const payment of partiallyRefunded) {
      const order = await ctx.db.get(payment.orderId);
      if (order && !isFinalOrderStatus(order.status)) {
        partialOnOpenOrders.push(payment);
      }
    }

    const seen = new Set<string>();
    const stuck = [
      ...inFlight,
      ...fundedOnFinalOrders,
      ...partialOnOpenOrders,
    ].filter((payment) => {
      if (seen.has(payment._id)) return false;
      seen.add(payment._id);
      return true;
    });

    return await Promise.all(
      stuck.map(async (payment) => {
        const order = await ctx.db.get(payment.orderId);
        const client = order ? await ctx.db.get(order.clientId) : null;
        const freelancer = order ? await ctx.db.get(order.freelancerId) : null;
        const since = payment.statusUpdatedAt ?? payment._creationTime;
        return {
          ...payment,
          orderTitle: order?.title ?? "(deleted order)",
          orderStatus: order?.status ?? null,
          clientEmail: client?.email ?? null,
          freelancerEmail: freelancer?.email ?? null,
          stuckForMs: Date.now() - since,
        };
      })
    );
  },
});

/** Audit trail for an admin reconciliation, written by the action. */
export const logSettlementReconcile = internalMutation({
  args: {
    adminId: v.id("users"),
    paymentId: v.id("payments"),
    outcome: v.string(),
    details: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    await ctx.db.insert("activityLogs", {
      action: "Stuck Payment Reconciled",
      details: `${args.outcome} — ${args.details}`,
      userId: args.adminId,
      timestamp: Date.now(),
      relatedId: args.paymentId,
    });
    return null;
  },
});

// devSetFreelancerPayoutReady was removed — it had NO auth check and could be
// called by any logged-in user to bypass Razorpay payout onboarding for any profile.

