import { v } from "convex/values";
import { mutation, query, internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import { enforceRateLimit } from "./rateLimiter";
import { assertNotSuspended } from "./lib/accountStatus";
import { Id } from "./_generated/dataModel";
import { computeFreelancerPayout, computePlatformFee } from "./lib/fees";
import { isEmailVerified } from "./lib/emailVerification";
import { PENDING_PAYMENT_TIMEOUT_MS } from "./lib/orderTimeouts";
import { assertPaymentsEnabled } from "./lib/paymentsGate";

export const getNotifications = query({
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      return [];
    }

    // Only the newest 50 are shown; the badge shows "50+" when all are unread.
    return ctx.db
      .query("notifications")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .take(50);
  },
});

export const markAsRead = mutation({
  args: {
    notificationId: v.id("notifications"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const notification = await ctx.db.get(args.notificationId);
    // Only the notification's owner may mark it as read.
    if (!notification || notification.userId !== userId) return null;

    await ctx.db.patch(args.notificationId, { isRead: true });
    return null;
  },
});

// Number of notifications cleared per transaction. Large enough that a
// typical user finishes in one call, small enough to stay well inside
// Convex's per-mutation document limits.
const NOTIFICATION_BATCH_SIZE = 200;

export const markAllAsRead = mutation({
  args: {},
  returns: v.null(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    // Clear one bounded batch here, then hand the rest to scheduled runs so
    // no single transaction ever walks the whole unread backlog.
    const clearedAll = await clearUnreadBatch(ctx, userId);
    if (!clearedAll) {
      await ctx.scheduler.runAfter(0, internal.proposals.markAllAsReadBatch, {
        userId,
      });
    }

    return null;
  },
});

export const markAllAsReadBatch = internalMutation({
  args: {
    userId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const clearedAll = await clearUnreadBatch(ctx, args.userId);
    if (!clearedAll) {
      await ctx.scheduler.runAfter(0, internal.proposals.markAllAsReadBatch, {
        userId: args.userId,
      });
    }

    return null;
  },
});

// Marks up to NOTIFICATION_BATCH_SIZE unread notifications for `userId` as
// read. Returns true when the unread backlog is exhausted (or there was
// nothing to clear).
async function clearUnreadBatch(
  ctx: MutationCtx,
  userId: Id<"users">
): Promise<boolean> {
  const unreadNotifications = await ctx.db
    .query("notifications")
    .withIndex("by_read_status", (q) =>
      q.eq("userId", userId).eq("isRead", false)
    )
    .take(NOTIFICATION_BATCH_SIZE);

  for (const notification of unreadNotifications) {
    await ctx.db.patch(notification._id, { isRead: true });
  }

  return unreadNotifications.length < NOTIFICATION_BATCH_SIZE;
}

export const acceptProposal = mutation({
  args: {
    proposalId: v.id("proposals"),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("You must be logged in to accept a proposal.");
    }

    assertPaymentsEnabled();

    await assertNotSuspended(ctx, userId as Id<"users">);

    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "proposal_accept",
      20,
      24 * 60 * 60 * 1000,
      "You have accepted too many proposals today. Please try again tomorrow."
    );

    const proposalToAccept = await ctx.db.get(args.proposalId);
    if (!proposalToAccept) {
      throw new Error("Proposal not found.");
    }

    const project = await ctx.db.get(proposalToAccept.projectId);
    if (project?.clientId !== userId) {
      throw new Error("You are not authorized to accept proposals for this project.");
    }
    if (project.status !== "open") {
      throw new Error("This project is not open for accepting proposals.");
    }

    // Placing an order requires a trusted address, same as direct hiring.
    const acceptingProfile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    if (!(await isEmailVerified(ctx, userId, acceptingProfile))) {
      throw new Error(
        "Please verify your email address before placing an order. " +
          "Go to Dashboard → Account Settings to resend the verification link."
      );
    }

    // Prevent duplicate order creation for this project
    const existingOrder = await ctx.db
      .query("orders")
      .withIndex("by_client", (q) => q.eq("clientId", project.clientId))
      .filter((q) => q.eq(q.field("projectId"), project._id))
      .first();
    if (existingOrder && existingOrder.status !== "cancelled") {
      throw new Error("An order already exists for this project.");
    }

    const freelancerProfile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", proposalToAccept.freelancerId))
      .unique();

    if (!freelancerProfile?.isPayoutReady) {
      throw new Error(
        "This freelancer is still completing Razorpay payout verification and cannot be hired yet."
      );
    }

    // Mark proposal as payment pending instead of accepted
    await ctx.db.patch(args.proposalId, { status: "payment_pending" });

    const platformFee = computePlatformFee(proposalToAccept.proposedPrice);
    const freelancerPayout = computeFreelancerPayout(proposalToAccept.proposedPrice);

    // Create the Order record with 'pending_payment' status
    const orderId = await ctx.db.insert("orders", {
      projectId: proposalToAccept.projectId,
      freelancerId: proposalToAccept.freelancerId,
      clientId: project.clientId,
      title: project.title,
      description: project.description,
      price: proposalToAccept.proposedPrice,
      platformFee,
      freelancerPayout,
      deliveryTime: proposalToAccept.deliveryTime,
      status: "pending_payment",
    });

    // Notify the freelancer in-app
    await ctx.db.insert("notifications", {
      userId: proposalToAccept.freelancerId,
      type: "proposalAccepted",
      message: `Your proposal for "${project.title}" has been accepted! Waiting for client payment.`,
      link: "/dashboard?tab=orders",
      isRead: false,
    });

    // An abandoned checkout must not block this project forever: the expired
    // order is cancelled, the proposal returns to `pending`, and the client can
    // accept again. The job is a no-op once payment lands.
    await ctx.scheduler.runAfter(
      PENDING_PAYMENT_TIMEOUT_MS,
      internal.projects.expirePendingPaymentOrder,
      { orderId }
    );

    // Log activity
    await ctx.db.insert("activityLogs", {
      action: "Proposal Accepted",
      details: `Proposal for project "${project.title}" accepted. Price: ${proposalToAccept.proposedPrice}`,
      userId,
      timestamp: Date.now(),
      relatedId: orderId,
    });

    // Send email notification to the freelancer
    const freelancerUser = await ctx.db.get(proposalToAccept.freelancerId);
    if (freelancerUser?.email) {
      const latestFreelancerProfile = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", proposalToAccept.freelancerId))
        .unique();

      await ctx.scheduler.runAfter(
        0,
        internal.email.sendProposalAcceptedEmail,
        {
          toEmail: freelancerUser.email,
          toName: latestFreelancerProfile
            ? `${latestFreelancerProfile.firstName} ${latestFreelancerProfile.lastName}`
            : freelancerUser.email,
          projectTitle: project.title,
          agreedPrice: proposalToAccept.proposedPrice,
          orderId: orderId,
        }
      );
    }

    return orderId;
  },
});

export const rejectProposal = mutation({
  args: {
    proposalId: v.id("proposals"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("You must be logged in to reject a proposal.");
    }

    await assertNotSuspended(ctx, userId as Id<"users">);

    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "proposal_reject",
      40,
      24 * 60 * 60 * 1000,
      "You are rejecting proposals too quickly. Please try again later."
    );

    const proposalToReject = await ctx.db.get(args.proposalId);
    if (!proposalToReject) {
      throw new Error("Proposal not found.");
    }

    const project = await ctx.db.get(proposalToReject.projectId);
    if (project?.clientId !== userId) {
      throw new Error("You are not authorized to reject proposals for this project.");
    }

    await ctx.db.patch(args.proposalId, { status: "rejected" });

    await ctx.db.insert("notifications", {
      userId: proposalToReject.freelancerId,
      type: "proposal_rejected",
      message: `Your proposal for "${project.title}" was not selected.`,
      isRead: false,
      link: "/dashboard?tab=browse",
    });

    const freelancerUser = await ctx.db.get(proposalToReject.freelancerId);
    if (freelancerUser?.email) {
      const freelancerProfile = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", proposalToReject.freelancerId))
        .unique();

      await ctx.scheduler.runAfter(0, internal.email.sendProposalRejectedEmail, {
        toEmail: freelancerUser.email,
        toName: freelancerProfile
          ? `${freelancerProfile.firstName} ${freelancerProfile.lastName}`
          : freelancerUser.email,
        projectTitle: project.title,
      });
    }

    // Log activity
    await ctx.db.insert("activityLogs", {
      action: "Proposal Rejected",
      details: `Proposal for project "${project.title}" rejected.`,
      userId,
      timestamp: Date.now(),
      relatedId: args.proposalId,
    });

    return null;
  },
});

// getProposalsDev was removed — it returned ALL proposals with zero auth check.
// Use getProposalsForProject (projectRequests.ts) which enforces client/freelancer ownership.
