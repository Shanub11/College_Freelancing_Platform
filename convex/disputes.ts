import { v } from "convex/values";
import { mutation, query, MutationCtx } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import { enforceRateLimit } from "./rateLimiter";
import { Doc, Id } from "./_generated/dataModel";
import { requireAdmin } from "./adminHelpers";
import {
  AUTO_COMPLETE_DELAY_MS,
  canTransitionOrder,
  normalizeOrderStatus,
  transitionOrder,
} from "./lib/orderState";

/**
 * Moves an order to its final status for a money-moving dispute resolution.
 * An order already in the matching final status is left alone so the money
 * action can be retried; an order final in the other status is rejected.
 */
async function closeOrderForDispute(
  ctx: MutationCtx,
  order: Doc<"orders">,
  target: "completed" | "cancelled"
): Promise<void> {
  const current = normalizeOrderStatus(order.status);
  if (current === "completed" || current === "cancelled") {
    if (current === target) return;
    throw new Error(
      `This order is already ${current}. Dismiss the ticket to close it without moving money.`
    );
  }
  await transitionOrder(ctx, order, target, "admin");
}

/**
 * Admin queues are pull-only; without a push, a new dispute can sit unseen
 * while escrow money is held. Alerting failures are logged, never surfaced to
 * the person opening the ticket. Only ticket metadata is included — never
 * chat contents or KYC values.
 */
async function alertNewTicket(
  ctx: any,
  disputeId: string,
  reporterId: string,
  reason: string,
  reference?: string
): Promise<void> {
  try {
    await ctx.scheduler.runAfter(0, internal.email.sendAdminAlert, {
      subject: "New dispute / support ticket",
      summary: `Ticket ${disputeId} opened by user ${reporterId}${
        reference ? ` (${reference})` : ""
      }.`,
      details: reason.slice(0, 500),
    });
  } catch (error) {
    console.error("[ops alert] could not schedule new-ticket alert:", error);
  }
}

export const openDispute = mutation({
  args: {
    projectId: v.optional(v.id("projectRequests")),
    orderId: v.optional(v.id("orders")),
    reason: v.string(),
    amount: v.optional(v.number()),
  },
  returns: v.id("disputes"),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Unauthorized");

    if (!args.reason || args.reason.trim().length < 10) {
      throw new Error("Please provide a reason of at least 10 characters.");
    }

    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "dispute_open",
      2,
      24 * 60 * 60 * 1000,
      "You can only open 2 support tickets per day."
    );

    if (args.orderId) {
      const order = await ctx.db.get(args.orderId);
      if (!order) throw new Error("Order not found");
      if (order.clientId !== userId && order.freelancerId !== userId) {
        throw new Error("You are not part of this order");
      }
      if (order.status === "completed" || order.status === "cancelled") {
        throw new Error("This order is already finalised and cannot be disputed.");
      }
      if (args.amount !== undefined) {
        if (!Number.isFinite(args.amount) || args.amount <= 0) {
          throw new Error("Enter a disputed amount greater than zero.");
        }
        if (args.amount > order.price) {
          throw new Error("The disputed amount cannot exceed the order price.");
        }
      }
      
      const existingDispute = await ctx.db
        .query("disputes")
        .withIndex("by_orderId", (q) => q.eq("orderId", args.orderId))
        .filter((q) => q.eq(q.field("status"), "open"))
        .first();

      if (existingDispute) throw new Error("A dispute is already open for this order");
      
      const actor = order.clientId === userId ? "client" : "freelancer";
      if (!canTransitionOrder(order.status, "disputed", actor)) {
        throw new Error("This order cannot be disputed in its current state.");
      }

      const disputeId = await ctx.db.insert("disputes", {
        // An order dispute always belongs to the order's own project. Never
        // trust a project id supplied by the caller for an order ticket.
        projectId: order.projectId,
        orderId: args.orderId,
        creatorId: userId,
        reason: args.reason,
        description: args.reason,
        amount: args.amount,
        status: "open",
      });

      await transitionOrder(ctx, order, "disputed", actor);
      await ctx.db.patch(args.orderId, { statusBeforeDispute: order.status });
      if (order.projectId) {
         await ctx.db.patch(order.projectId, { status: "disputed" });
      }

      // Tell the other party that support is now involved.
      const counterpartyId =
        order.clientId === userId ? order.freelancerId : order.clientId;
      await ctx.db.insert("notifications", {
        userId: counterpartyId,
        type: "dispute_opened",
        message: `A support ticket was opened for order "${order.title}". Our team will review it.`,
        isRead: false,
        link: "/dashboard?tab=orders",
      });

      await ctx.db.insert("activityLogs", {
        action: "Dispute Opened",
        details: `Dispute opened for order ${args.orderId} by user ${userId}. Reason: ${args.reason}`,
        userId,
        timestamp: Date.now(),
        relatedId: args.orderId,
      });

      await alertNewTicket(
        ctx,
        disputeId,
        userId,
        args.reason,
        `order ${args.orderId}`
      );

      return disputeId;
    } else if (args.projectId) {
      const project = await ctx.db.get(args.projectId);
      if (!project) throw new Error("Project not found");

      if (project.clientId !== userId && project.selectedFreelancer !== userId) {
        throw new Error("You are not part of this project");
      }

      if (project.status === "completed" || project.status === "cancelled" || project.status === "open") {
        throw new Error("Cannot dispute a project in this status");
      }

      const existingDispute = await ctx.db
        .query("disputes")
        .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId!))
        .filter((q) => q.eq(q.field("status"), "open"))
        .first();

      if (existingDispute) {
        throw new Error("A dispute is already open for this project");
      }

      const disputeId = await ctx.db.insert("disputes", {
        projectId: args.projectId,
        creatorId: userId,
        reason: args.reason,
        description: args.reason,
        amount: args.amount,
        status: "open",
      });

      await ctx.db.patch(args.projectId, {
        status: "disputed",
      });

      // Tell the other party that support is now involved.
      const counterpartyId =
        project.clientId === userId ? project.selectedFreelancer : project.clientId;
      if (counterpartyId) {
        await ctx.db.insert("notifications", {
          userId: counterpartyId,
          type: "dispute_opened",
          message: `A support ticket was opened for project "${project.title}". Our team will review it.`,
          isRead: false,
          link: "/dashboard?tab=orders",
        });
      }

      await ctx.db.insert("activityLogs", {
        action: "Dispute Opened",
        details: `Dispute opened for project ${args.projectId} by user ${userId}. Reason: ${args.reason}`,
        userId,
        timestamp: Date.now(),
        relatedId: args.projectId,
      });

      await alertNewTicket(
        ctx,
        disputeId,
        userId,
        args.reason,
        `project ${args.projectId}`
      );

      return disputeId;
    } else {
      // General support ticket
      const disputeId = await ctx.db.insert("disputes", {
        creatorId: userId,
        reason: args.reason,
        description: args.reason,
        status: "open",
      });

      await ctx.db.insert("activityLogs", {
        action: "Support Ticket Opened",
        details: `Support ticket opened by user ${userId}. Reason: ${args.reason}`,
        userId,
        timestamp: Date.now(),
        relatedId: disputeId,
      });

      await alertNewTicket(ctx, disputeId, userId, args.reason);

      // Send email to the user confirming their ticket was received
      const creatorUser = await ctx.db.get(userId);
      if (creatorUser?.email) {
        const creatorProfile = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .unique();

        await ctx.scheduler.runAfter(
          0,
          internal.email.sendDisputeOpenedEmail,
          {
            toEmail: creatorUser.email,
            toName: creatorProfile
              ? `${creatorProfile.firstName} ${creatorProfile.lastName}`
              : creatorUser.email,
            disputeReason: args.reason,
            projectTitle: undefined,
          }
        );
      }

      return disputeId;
    }
  },
});

export const getOpenTickets = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    const disputes = await ctx.db
      .query("disputes")
      .withIndex("by_status", (q) => q.eq("status", "open"))
      .take(100);

    const disputeTickets = await Promise.all(
      disputes.map(async (d) => {
        const project = d.projectId ? await ctx.db.get(d.projectId) : null;
        const order = d.orderId ? await ctx.db.get(d.orderId) : null;
        const creatorProfile = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", d.creatorId))
          .unique();
        return {
          ...d,
          project,
          order,
          creatorName: creatorProfile
            ? `${creatorProfile.firstName} ${creatorProfile.lastName}`
            : "Unknown",
        };
      })
    );

    // General support messages and order disputes share one inbox, so an
    // order-originated message is never hidden in a second queue.
    const messages = await ctx.db.query("contactMessages").order("desc").take(200);
    const supportTickets = messages.filter((message) => message.status === "open");

    // Resolve the order/project a support message was opened from so the admin
    // can act without turning an opaque id into a manual lookup. The form
    // stores these as free-form strings, so an id that does not normalize is
    // treated as a reference only.
    const supportWithContext = await Promise.all(
      supportTickets.map(async (message) => {
        const orderId = message.orderId
          ? ctx.db.normalizeId("orders", message.orderId)
          : null;
        const projectId = message.projectId
          ? ctx.db.normalizeId("projectRequests", message.projectId)
          : null;

        const order = orderId ? await ctx.db.get(orderId) : null;
        const project = projectId ? await ctx.db.get(projectId) : null;

        return {
          ...message,
          order: order
            ? {
                _id: order._id,
                title: order.title,
                status: order.status,
                price: order.price,
              }
            : null,
          project: project
            ? {
                _id: project._id,
                title: project.title,
                status: project.status,
              }
            : null,
        };
      })
    );

    return { disputes: disputeTickets, support: supportWithContext };
  },
});

export const resolveDispute = mutation({
  args: {
    disputeId: v.id("disputes"),
    resolution: v.union(
      v.literal("resolved_refund"),
      v.literal("resolved_release"),
      v.literal("resolved_general"),
      // Refund the amount the admin entered and release the rest.
      v.literal("resolved_partial")
    ),
    notes: v.string(),
    // Refund amount in rupees entered by the admin for a partial settlement.
    refundAmount: v.optional(v.number()),
  },
  returns: v.id("disputes"),
  handler: async (ctx, args) => {
    const adminId = await requireAdmin(ctx);

    const dispute = await ctx.db.get(args.disputeId);
    if (!dispute) throw new Error("Dispute not found");

    if (dispute.status !== "open") throw new Error("Dispute is already resolved");

    // A partial settlement is a refund of the amount the admin enters plus a
    // release of the rest through the existing claim/refund/transfer helpers.
    // The amount typed on the ticket is only a claim; it is never trusted as
    // the payout instruction.
    let resolution: typeof args.resolution = args.resolution;
    let partialRefund = 0;
    if (resolution === "resolved_partial") {
      const disputedOrder = dispute.orderId ? await ctx.db.get(dispute.orderId) : null;
      if (!disputedOrder) {
        throw new Error("Only an order dispute can be settled partially.");
      }

      const requested = Math.round(args.refundAmount ?? Number.NaN);
      if (
        args.refundAmount === undefined ||
        !Number.isFinite(requested) ||
        requested <= 0
      ) {
        throw new Error(
          "The partial refund amount must be greater than zero and less than the order price."
        );
      }
      if (requested >= disputedOrder.price) {
        throw new Error(
          "The partial refund amount must be less than the order price."
        );
      }

      // Refuse to close the ticket unless the money can actually move: the
      // action must not fail after the dispute has been marked resolved.
      const payment = await ctx.runQuery(internal.payments.getPaymentByOrderId, {
        orderId: disputedOrder._id,
      });
      if (
        !payment ||
        payment.status !== "funded" ||
        !payment.razorpayPaymentId
      ) {
        throw new Error("This order's payment is not in a refundable state.");
      }
      const { freelancerProfile } = await ctx.runQuery(
        internal.payments.getOrderAndFreelancer,
        { orderId: disputedOrder._id }
      );
      if (
        !freelancerProfile?.razorpayAccountId ||
        !freelancerProfile.isPayoutReady
      ) {
        throw new Error(
          "The freelancer's payout account is not ready for a split settlement."
        );
      }
      partialRefund = requested;
    }

    // Money-moving resolutions are only meaningful for an order that has an
    // escrow payment. Reject them before the ticket is closed, otherwise the
    // dispute would read "resolved" while the refund/release action fails and
    // no one can retry it.
    if (
      (resolution === "resolved_refund" || resolution === "resolved_release") &&
      !dispute.orderId
    ) {
      throw new Error(
        "This ticket has no escrow payment. Dismiss it to close it without moving money."
      );
    }

    if (
      (resolution === "resolved_refund" || resolution === "resolved_release") &&
      dispute.orderId
    ) {
      const payment = await ctx.runQuery(internal.payments.getPaymentByOrderId, {
        orderId: dispute.orderId,
      });

      if (payment) {
        if (resolution === "resolved_refund") {
          const refundable =
            payment.status === "refunded" ||
            payment.status === "partially_settled" ||
            (payment.status === "funded" && Boolean(payment.razorpayPaymentId));
          if (!refundable) {
            throw new Error("This order's payment is not in a refundable state.");
          }
        } else {
          const releasable =
            payment.status === "funded" ||
            payment.status === "releasing" ||
            payment.status === "released";
          if (!releasable) {
            throw new Error("This order's payment is not in a releasable state.");
          }
          if (payment.status === "funded") {
            const { freelancerProfile } = await ctx.runQuery(
              internal.payments.getOrderAndFreelancer,
              { orderId: dispute.orderId }
            );
            if (
              !freelancerProfile?.razorpayAccountId ||
              !freelancerProfile.isPayoutReady
            ) {
              throw new Error(
                "The freelancer's payout account is not ready for a release."
              );
            }
          }
        }
      }
    }

    await ctx.db.patch(args.disputeId, {
      status: resolution,
      resolutionNotes: args.notes,
      resolvedBy: adminId,
      resolvedAt: Date.now(),
    });

    if (resolution === "resolved_general") {
      // The ticket is closed but escrow does not move, so the work must be able
      // to continue: leaving the order at "disputed" would hide every action
      // button (approve, revision, delivery) and strand the held funds forever.
      // Restore the state the order was in when the dispute flipped it.
      if (dispute.projectId) {
        const project = await ctx.db.get(dispute.projectId);
        if (project?.status === "disputed") {
          await ctx.db.patch(dispute.projectId, { status: "in_progress" });
        }
      }
      if (dispute.orderId) {
        const disputedOrder = await ctx.db.get(dispute.orderId);
        if (disputedOrder && disputedOrder.status === "disputed") {
          const saved = disputedOrder.statusBeforeDispute
            ? normalizeOrderStatus(disputedOrder.statusBeforeDispute)
            : null;
          const restorable =
            saved === "submitted" ||
            saved === "active" ||
            saved === "pending_payment" ||
            saved === "revision_requested";
          let restoredStatus: "submitted" | "active" | "pending_payment" | "revision_requested";
          if (restorable) {
            restoredStatus = saved as typeof restoredStatus;
          } else {
            // Old disputes did not store the previous status; keep the guess.
            const payments = await ctx.db
              .query("payments")
              .withIndex("by_orderId", (q) => q.eq("orderId", dispute.orderId!))
              .collect();
            const escrowFunded = payments.some(
              (payment) =>
                payment.status !== "pending" &&
                payment.status !== "failed" &&
                payment.status !== "refunded" &&
                payment.status !== "partially_refunded"
            );
            restoredStatus =
              disputedOrder.deliveryMessage || disputedOrder.submittedAt
                ? "submitted"
                : escrowFunded
                  ? "active"
                  : "pending_payment";
          }
          // Cancel the old auto-complete job (it skips disputed orders) so a
          // fresh one can be scheduled for a restored submission.
          if (disputedOrder.autoCompleteJobId) {
            try {
              await ctx.scheduler.cancel(disputedOrder.autoCompleteJobId);
            } catch (e) {}
          }
          await transitionOrder(ctx, disputedOrder, restoredStatus, "admin");
          await ctx.db.patch(dispute.orderId, { statusBeforeDispute: undefined });
          if (restoredStatus === "submitted") {
            const jobId = await ctx.scheduler.runAfter(
              AUTO_COMPLETE_DELAY_MS,
              internal.projects.autoCompleteOrder,
              { orderId: dispute.orderId, submittedAt: disputedOrder.submittedAt }
            );
            await ctx.db.patch(dispute.orderId, { autoCompleteJobId: jobId });
          } else {
            await ctx.db.patch(dispute.orderId, {
              autoCompleteJobId: undefined,
            });
          }
        }
      }
    } else if (resolution === "resolved_partial") {
      // The work stands and escrow is split, so the job ends completed.
      if (dispute.projectId) {
        await ctx.db.patch(dispute.projectId, { status: "completed" });
      }
      if (dispute.orderId) {
        const disputedOrder = await ctx.db.get(dispute.orderId);
        if (!disputedOrder) throw new Error("Order not found");
        await closeOrderForDispute(ctx, disputedOrder, "completed");
        await ctx.scheduler.runAfter(
          0,
          internal.paymentActions.settleDisputePartially,
          { orderId: dispute.orderId, refundAmount: partialRefund }
        );
      }
    } else {
      if (dispute.projectId) {
        const projectStatus = resolution === "resolved_refund" ? "cancelled" : "completed";
        await ctx.db.patch(dispute.projectId, { status: projectStatus });
      }
      if (dispute.orderId) {
        const orderStatus = resolution === "resolved_refund" ? "cancelled" : "completed";
        const disputedOrder = await ctx.db.get(dispute.orderId);
        if (!disputedOrder) throw new Error("Order not found");
        await closeOrderForDispute(ctx, disputedOrder, orderStatus);

        if (resolution === "resolved_release") {
          await ctx.scheduler.runAfter(
            0,
            internal.paymentActions.releaseEscrowForDispute,
            { orderId: dispute.orderId }
          );
        }

        if (resolution === "resolved_refund") {
          await ctx.scheduler.runAfter(
            0,
            internal.paymentActions.refundPaymentForDispute,
            { orderId: dispute.orderId }
          );
        }
      }
    }

    // Notify both parties with the outcome, in-app and by email.
    const order = dispute.orderId ? await ctx.db.get(dispute.orderId) : null;
    const project = dispute.projectId ? await ctx.db.get(dispute.projectId) : null;
    const orderTitle = order?.title || project?.title || "your order";
    const parties = [dispute.creatorId];
    if (order) {
      parties.push(
        order.clientId === dispute.creatorId ? order.freelancerId : order.clientId
      );
    }
    const outcomeLabel =
      resolution === "resolved_refund"
        ? "Refund issued to the client"
        : resolution === "resolved_release"
          ? "Funds released to the freelancer"
          : resolution === "resolved_partial"
            ? `₹${partialRefund.toLocaleString(
                "en-IN"
              )} refunded to the client and the rest released to the freelancer`
            : "Ticket closed";

    for (const partyId of parties) {
      await ctx.db.insert("notifications", {
        userId: partyId,
        type: "dispute_resolved",
        message: `Support resolved the ticket for "${orderTitle}": ${outcomeLabel}.`,
        isRead: false,
        link: "/dashboard?tab=orders",
      });

      const partyUser = await ctx.db.get(partyId);
      if (partyUser?.email) {
        await ctx.scheduler.runAfter(
          0,
          internal.email.sendDisputeResolvedEmail,
          {
            toEmail: partyUser.email,
            toName: partyUser.email,
            orderTitle,
            resolution: outcomeLabel,
            notes: args.notes,
          }
        );
      }
    }

    await ctx.db.insert("activityLogs", {
      action: "Dispute Resolved",
      details: `Dispute ${args.disputeId} resolved as ${resolution}${
        resolution === "resolved_partial" ? ` (refund ₹${partialRefund})` : ""
      }. Notes: ${args.notes}`,
      userId: adminId,
      timestamp: Date.now(),
      relatedId: dispute.projectId || args.disputeId,
    });

    return args.disputeId;
  },
});
