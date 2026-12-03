import { v } from "convex/values";
import { mutation, internalMutation, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";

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

    // IDEMPOTENCY CHECK: If already funded, this is a duplicate webhook.
    // Do nothing and return success so Razorpay stops retrying.
    if (payment.status === "funded" || payment.status === "released") {
      console.log(
        `[Webhook] Payment ${payment._id} already has status "${payment.status}". ` +
        `Duplicate webhook for Razorpay Order ID: ${args.razorpayOrderId}. Skipping.`
      );
      return null;
    }

    // Only process if currently in "pending" status
    if (payment.status !== "pending") {
      console.warn(
        `[Webhook] Payment ${payment._id} has unexpected status "${payment.status}" ` +
        `for Razorpay Order ID: ${args.razorpayOrderId}. Skipping.`
      );
      return null;
    }

    // Mark payment as funded
    await ctx.db.patch(payment._id, {
      status: "funded",
      razorpayPaymentId: args.razorpayPaymentId,
      razorpayTransferId: args.razorpayTransferId,
    });

    // Update order status
    await ctx.db.patch(payment.orderId, {
      status: "active",
    });

    const order = await ctx.db.get(payment.orderId);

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

export const getPaymentByOrderId = internalQuery({
  args: { orderId: v.id("orders") },
  handler: async (ctx, args) => {
    return await ctx.db
      .query("payments")
      .withIndex("by_orderId", (q) => q.eq("orderId", args.orderId))
      .first();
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

    await ctx.db.patch(args.paymentId, { status: "releasing" });
    return { claimed: true };
  },
});

export const claimEscrowRefund = internalMutation({
  args: { paymentId: v.id("payments") },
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

    await ctx.db.patch(args.paymentId, { status: "refunding" });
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
      await ctx.db.patch(args.paymentId, { status: "funded" });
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


// devSetFreelancerPayoutReady was removed — it had NO auth check and could be
// called by any logged-in user to bypass Razorpay payout onboarding for any profile.

