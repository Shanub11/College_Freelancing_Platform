import { v } from "convex/values";
import { query, mutation, internalMutation } from "./_generated/server";
import { Doc, Id } from "./_generated/dataModel";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import { enforceRateLimit } from "./rateLimiter";
import { assertNotSuspended } from "./lib/accountStatus";
import { computeFreelancerPayout, computePlatformFee } from "./lib/fees";
import { isEmailVerified } from "./lib/emailVerification";
import { enforceModerationOnFields } from "./moderation";
import { paginationOptsValidator } from "convex/server";
import {
  PENDING_PAYMENT_TIMEOUT_HOURS,
  PENDING_PAYMENT_TIMEOUT_MS,
} from "./lib/orderTimeouts";
import { toPublicProfile } from "./lib/publicProfile";
import { assertOwnsUpload } from "./lib/uploads";
import { assertPaymentsEnabled } from "./lib/paymentsGate";
import {
  AUTO_COMPLETE_DELAY_MS,
  canTransitionOrder,
  findFundedPayment,
  normalizeOrderStatus,
  transitionOrder,
} from "./lib/orderState";

type ProfilePortfolioItem = NonNullable<Doc<"profiles">["portfolioItems"]>[number];

// Status helper: orders may have legacy "in_progress" status which maps
// to the current "active" status. Use this when displaying order status.
export function normalizeDisplayStatus(status: string): string {
  if (status === "in_progress") return "active";
  return status;
}

export const createProject = mutation({
  args: {
    title: v.string(),
    description: v.string(),
    category: v.string(),
    deadline: v.number(),
    skills: v.array(v.string()),
  },
  returns: v.id("projectRequests"),
  handler: async (ctx, args) => {
    const clientId = await getAuthUserId(ctx);
    if (!clientId) {
      throw new Error("You must be logged in to create a project.");
    }

    await assertNotSuspended(ctx, clientId as Id<"users">);

    // Require a verified email before the first transaction, so projects and
    // transactional emails always reach a real inbox.
    const postingProfile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", clientId))
      .unique();
    if (!(await isEmailVerified(ctx, clientId, postingProfile))) {
      throw new Error(
        "Please verify your email address before posting a project. " +
          "Go to Dashboard → Account Settings → Verify email."
      );
    }

    // Server-side length validation
    if (args.title.trim().length < 10) {
      throw new Error("Project title must be at least 10 characters.");
    }
    if (args.title.length > 200) {
      throw new Error("Project title is too long. Maximum 200 characters.");
    }
    if (args.description.trim().length < 50) {
      throw new Error(
        "Project description must be at least 50 characters. " +
        "Please describe your project in more detail."
      );
    }
    if (args.description.length > 10000) {
      throw new Error(
        "Project description is too long. Maximum 10000 characters."
      );
    }
    if (args.skills.length > 20) {
      throw new Error("Maximum 20 skills allowed per project.");
    }
    await enforceModerationOnFields(ctx, clientId as Id<"users">, [
      { fieldName: "project title", value: args.title },
      { fieldName: "project description", value: args.description },
    ]);

    await enforceRateLimit(
      ctx,
      clientId as Id<"users">,
      "project_create",
      3,
      60 * 60 * 1000,
      "You can only post 3 projects per hour."
    );

    const projectId = await ctx.db.insert("projectRequests", {
      clientId,
      status: "open",
      proposalCount: 0,
      ...args,
    });

    return projectId;
  },
});

export const getMyProjects = query({
  handler: async (ctx) => {
    const clientId = await getAuthUserId(ctx);
    if (!clientId) {
      return [];
    }

    const projects = await ctx.db
      .query("projectRequests")
      .withIndex("by_client", (q) => q.eq("clientId", clientId))
      .order("desc")
      .take(100);

    return Promise.all(projects.map(async (p) => {
      if (p.status !== "open") {
        const order = await ctx.db
          .query("orders")
          .withIndex("by_client", q => q.eq("clientId", clientId))
          .filter(q => q.eq(q.field("projectId"), p._id))
          .first();
        return { ...p, orderId: order?._id, orderStatus: order?.status };
      }
      return p;
    }));
  },
});

export const getProjects = query({
  args: {
    category: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    // Require auth so unauthenticated scrapers cannot enumerate all projects.
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const cap = Math.min(args.limit || 20, 50); // hard cap at 50

    if (args.category) {
      // Use by_status index first (index scan on "open"), then filter by category.
      // This avoids a full-table scan as the table grows large.
      return await ctx.db
        .query("projectRequests")
        .withIndex("by_status", (q) => q.eq("status", "open"))
        .filter((q) => q.eq(q.field("category"), args.category))
        .order("desc")
        .take(cap);
    }

    // No category — use the by_status index directly.
    return await ctx.db
      .query("projectRequests")
      .withIndex("by_status", (q) => q.eq("status", "open"))
      .order("desc")
      .take(cap);
  },
});

export const searchProjects = query({
  args: {
    searchTerm: v.string(),
    category: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const projects = await ctx.db
      .query("projectRequests")
      .withSearchIndex("search_projects", (q) => {
        const search = q.search("title", args.searchTerm).eq("status", "open");
        if (args.category) {
          return search.eq("category", args.category);
        }
        return search;
      })
      .take(20);
    return projects;
  },
});

export const getProjectById = query({
  args: { projectId: v.id("projectRequests") },
  async handler(ctx, args) {
    const project = await ctx.db.get(args.projectId);

    if (!project) {
      return null;
    }

    const clientProfile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", project.clientId))
      .first();

    if (!clientProfile) {
      // Return the project with a null client rather than crashing the page.
      // This can happen if an admin account is deleted while a project remains.
      return { ...project, client: null, proposalCount: project.proposalCount };
    }

    let profilePictureUrl = null;
    if (clientProfile.profilePicture) {
      profilePictureUrl = await ctx.storage.getUrl(clientProfile.profilePicture);
    }

    return {
      ...project,
      client: { ...toPublicProfile(clientProfile), profilePictureUrl },
      proposalCount: project.proposalCount,
    };
  },
});

export const getProposalsForProject = query({
  args: { projectId: v.id("projectRequests") },
  async handler(ctx, args) {
    // SECURITY: Only the project's client or a freelancer who submitted a
    // proposal may read proposals. Any other caller gets an empty array.
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    const project = await ctx.db.get(args.projectId);
    if (!project) return [];

    const isClient = project.clientId === userId;

    const ownProposal = await ctx.db
      .query("proposals")
      .withIndex("by_project_and_freelancer", (q) =>
        q.eq("projectId", args.projectId).eq("freelancerId", userId)
      )
      .first();

    if (!isClient && !ownProposal) return [];

    // Clients see all proposals; freelancers see only their own.
    const proposals = isClient
      ? await ctx.db
          .query("proposals")
          .withIndex("by_projectId", (q) => q.eq("projectId", args.projectId))
          .order("desc")
          .take(100)
      : ownProposal
      ? [ownProposal]
      : [];

    const proposalsWithFreelancer = await Promise.all(
      proposals.map(async (p) => {
        const freelancerProfile = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", p.freelancerId))
          .first();

        return {
          ...p,
          freelancerName: `${freelancerProfile?.firstName || ''} ${freelancerProfile?.lastName || ''}`.trim() || "A Freelancer",
          freelancerIsPayoutReady: freelancerProfile?.isPayoutReady === true,
        };
      })
    );

    return proposalsWithFreelancer;
  },
});

export const getMyClientOrders = query({
  args: {
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const clientId = await getAuthUserId(ctx);
    if (!clientId) {
      return { page: [], isDone: true, continueCursor: "" };
    }

    const result = await ctx.db
      .query("orders")
      .withIndex("by_client", (q) => q.eq("clientId", clientId))
      .filter((q) => q.eq(q.field("deletedAt"), undefined))
      .order("desc")
      .paginate(args.paginationOpts);

    const page = await Promise.all(
      result.page.map(async (order) => {
        const freelancerProfile = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", order.freelancerId))
          .first();

        let hasReviewed = false;
        const review = await ctx.db
          .query("reviews")
          .withIndex("by_order", (q) => q.eq("orderId", order._id))
          .filter((q) => q.eq(q.field("reviewerId"), clientId))
          .first();
        if (review) hasReviewed = true;

        // The disputing party needs to see the ticket's own state, not just
        // the order status the dispute flipped.
        const dispute = await ctx.db
          .query("disputes")
          .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
          .order("desc")
          .first();

        return {
          ...order,
          freelancer: freelancerProfile ? toPublicProfile(freelancerProfile) : null,
          orderId: order._id,
          hasReviewed,
          dispute: dispute
            ? {
                status: dispute.status,
                amount: dispute.amount ?? null,
                resolvedAt: dispute.resolvedAt ?? null,
              }
            : null,
        };
      })
    );

    return { ...result, page };
  },
});

export const getMyFreelancerOrders = query({
  args: {
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const freelancerId = await getAuthUserId(ctx);
    if (!freelancerId) {
      return { page: [], isDone: true, continueCursor: "" };
    }

    const result = await ctx.db
      .query("orders")
      .withIndex("by_freelancer", (q) => q.eq("freelancerId", freelancerId))
      .filter((q) => q.eq(q.field("deletedAt"), undefined))
      .order("desc")
      .paginate(args.paginationOpts);

    const page = await Promise.all(
      result.page.map(async (order) => {
        const clientProfile = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", order.clientId))
          .first();

        let hasReviewed = false;
        const review = await ctx.db
          .query("reviews")
          .withIndex("by_order", (q) => q.eq("orderId", order._id))
          .filter((q) => q.eq(q.field("reviewerId"), freelancerId))
          .first();
        if (review) hasReviewed = true;

        // The disputing party needs to see the ticket's own state, not just
        // the order status the dispute flipped.
        const dispute = await ctx.db
          .query("disputes")
          .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
          .order("desc")
          .first();

        return {
          ...order,
          client: clientProfile ? toPublicProfile(clientProfile) : null,
          orderId: order._id,
          hasReviewed,
          dispute: dispute
            ? {
                status: dispute.status,
                amount: dispute.amount ?? null,
                resolvedAt: dispute.resolvedAt ?? null,
              }
            : null,
        };
      })
    );

    return { ...result, page };
  },
});

export const getFreelancerPublicProfile = query({
  args: { userId: v.id("users") },
  async handler(ctx, args) {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();

    if (!profile) {
      return null;
    }

    const portfolioItems = profile.portfolioItems ? await Promise.all(profile.portfolioItems.map(async (item: ProfilePortfolioItem) => ({
      ...item,
      imageUrl: item.image ? await ctx.storage.getUrl(item.image) : null,
    }))) : [];
    
    // SECURITY: this query is reachable by any signed-in user (and by the
    // public profile route), so return only the shared public allow-list.
    const profileWithPortfolio = {
      ...toPublicProfile(profile),
      portfolioItems,
    };

    // Use the by_freelancer_and_status index to count completed orders
    // instead of fetching ALL orders with an unbounded .collect().
    const completedOrdersForStats = await ctx.db
      .query("orders")
      .withIndex("by_freelancer_and_status", (q) =>
        q.eq("freelancerId", args.userId).eq("status", "completed")
      )
      .order("desc")
      .take(200); // Hard cap — enough for accurate stats without risk of timeout

    const completedCount = completedOrdersForStats.length;
    let onTimeCount = 0;
    for (const o of completedOrdersForStats) {
      if ((o.deadline && o.submittedAt && o.submittedAt <= o.deadline) || !o.deadline) {
        onTimeCount++;
      }
    }
    // No completed orders means there is no on-time history to report.
    const onTimeRate = completedCount > 0 ? Math.round((onTimeCount / completedCount) * 100) : undefined;

    // Limit to 20 most recent completed orders to prevent unbounded N+1 queries
    const completedOrders = await ctx.db
      .query("orders")
      .withIndex("by_freelancer_and_status", (q) =>
        q.eq("freelancerId", args.userId).eq("status", "completed")
      )
      .order("desc")
      .take(20);

    const completedProjects = await Promise.all(completedOrders.map(async (order) => {
      let category = "Direct Order";
      if (order.projectId) {
         const proj = await ctx.db.get(order.projectId);
         if (proj) category = proj.category;
      } else if (order.gigId) {
         const gig = await ctx.db.get(order.gigId);
         if (gig) category = gig.category;
      }
      
      const review = await ctx.db
        .query("reviews")
        .withIndex("by_order", (q) => q.eq("orderId", order._id))
        .first();

      return {
        _id: order._id,
        title: order.title,
        description: order.description,
        category,
        review
      };
    }));

    const publicReviews = await ctx.db
      .query("reviews")
      .withIndex("by_reviewee", (q) => q.eq("revieweeId", args.userId))
      .order("desc")
      .take(50);
      
    const reviewsWithReviewer = await Promise.all(
      publicReviews.map(async (r) => {
        const reviewerProfile = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", r.reviewerId))
          .first();
        return {
          ...r,
          reviewerName: reviewerProfile ? `${reviewerProfile.firstName} ${reviewerProfile.lastName}` : "Anonymous"
        };
      })
    );

    // Cap activity log scan at 365 entries.
    // An unbounded .collect() on activityLogs can time out for power users
    // who have thousands of log entries. We only need recent activity for the heatmap.
    const activityLogs = await ctx.db
      .query("activityLogs")
      .filter((q) => q.eq(q.field("userId"), args.userId))
      .order("desc")
      .take(365);
      
    const activityMap: Record<string, number> = {};
    for (const log of activityLogs) {
      if (!log.timestamp) continue;
      const dateStr = new Date(log.timestamp).toISOString().split("T")[0];
      activityMap[dateStr] = (activityMap[dateStr] || 0) + 1;
    }

    const gigs = await ctx.db
      .query("gigs")
      .withIndex("by_freelancer", (q) => q.eq("freelancerId", args.userId))
      .filter((q) => q.eq(q.field("isActive"), true))
      .take(20);

    return { profile: profileWithPortfolio, completedProjects, reviews: reviewsWithReviewer, activityMap, gigs, onTimeRate };
  },
});

export const getClientPublicProfile = query({
  args: { userId: v.id("users") },
  async handler(ctx, args) {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .first();

    if (!profile) return null;

    const postedProjects = await ctx.db
      .query("projectRequests")
      .withIndex("by_client", (q) => q.eq("clientId", args.userId))
      .take(50); // Only what we need for a count.

    const completedOrders = await ctx.db
      .query("orders")
      .withIndex("by_client_and_status", (q) =>
        q.eq("clientId", args.userId).eq("status", "completed")
      )
      .take(50); // Only what we need for a count.

    const publicReviews = await ctx.db
      .query("reviews")
      .withIndex("by_reviewee", (q) => q.eq("revieweeId", args.userId))
      .order("desc")
      .take(50);
      
    const reviewsWithReviewer = await Promise.all(
      publicReviews.map(async (r) => {
        const reviewerProfile = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", r.reviewerId))
          .first();
        return {
          ...r,
          reviewerName: reviewerProfile ? `${reviewerProfile.firstName} ${reviewerProfile.lastName}` : "Anonymous"
        };
      })
    );

    // SECURITY: allow-list public fields only. This query is callable by any
    // signed-in user, so returning the raw profile document would expose
    // collegeEmail, studentId and payout/bank identifiers.
    const publicProfile = toPublicProfile(profile);

    return {
      profile: publicProfile,
      postedProjectsCount: postedProjects.length,
      completedHiresCount: completedOrders.length,
      reviews: reviewsWithReviewer,
    };
  },
});

export const completeOrderAndReleaseFunds = mutation({
  args: { orderId: v.id("orders") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Unauthorized");

    const order = await ctx.db.get(args.orderId);
    if (!order) throw new Error("Order not found");

    // Only the client who placed the order can release funds.
    if (order.clientId !== userId) {
      throw new Error("Unauthorized: only the client can release funds.");
    }

    // Settling money is never blocked for suspended accounts; releasing twice
    // is a no-op rather than a second payout.
    if (order.status === "completed") return null;

    // Approval releases escrow, so it is only valid once work was actually
    // delivered. Without this, a client could complete an order that was still
    // active (or never paid) and the refund/release action would fail after the
    // order was already marked completed.
    if (!canTransitionOrder(order.status, "completed", "client")) {
      throw new Error("Only a delivered order can be approved and released.");
    }

    // Releasing escrow requires money actually held in escrow; an unpaid order
    // must never be completed (it would allow fake reviews and XP).
    const fundedPayment = await findFundedPayment(ctx, args.orderId);
    if (!fundedPayment) {
      throw new Error("This order has no funded payment to release.");
    }

    const freelancerProfile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", order.freelancerId))
      .unique();
    if (!freelancerProfile?.isPayoutReady) {
      throw new Error("Freelancer payout account is still pending Razorpay approval.");
    }

    if (order.autoCompleteJobId) {
      try { await ctx.scheduler.cancel(order.autoCompleteJobId); } catch { /* ignore */ }
    }

    await transitionOrder(ctx, order, "completed", "client");
    await ctx.db.patch(args.orderId, {
      completedAt: Date.now(),
    });

    if (order.projectId) {
      await ctx.db.patch(order.projectId, { status: "completed" });
    }

    // The freelancer is notified by `payments.markAsReleased` once the Razorpay
    // transfer actually succeeds, so a failed payout cannot announce itself as
    // released.

    // Trigger the actual Razorpay escrow transfer — uses the NORMAL COMPLETION
    // path (not the dispute path) so they can diverge independently in future.
    await ctx.scheduler.runAfter(
      0,
      internal.paymentActions.releaseEscrowForNormalCompletion,
      { orderId: args.orderId }
    );

    // ── Progression: Award XP for verified project completion ──
    // CRITICAL: XP is only awarded here (verified, paid, client-confirmed).
    // Never award from self-reported or unverified data.
    await ctx.scheduler.runAfter(0, internal.progression.awardXp, {
      userId: order.freelancerId,
      eventType: "project_completed",
      sourceId: args.orderId,
    });

    // Award on-time delivery bonus if submitted before deadline
    if (order.deadline && order.submittedAt && order.submittedAt <= order.deadline) {
      await ctx.scheduler.runAfter(0, internal.progression.awardXp, {
        userId: order.freelancerId,
        eventType: "on_time_delivery",
        sourceId: args.orderId,
      });
    }

    // Check repeat client bonus (same client has 2+ completed orders with this freelancer)
    const priorOrders = await ctx.db
      .query("orders")
      .withIndex("by_freelancer_and_status", (q) =>
        q.eq("freelancerId", order.freelancerId).eq("status", "completed")
      )
      .filter((q) => q.eq(q.field("clientId"), order.clientId))
      .take(5);
    if (priorOrders.length >= 2) {
      await ctx.scheduler.runAfter(0, internal.progression.awardXp, {
        userId: order.freelancerId,
        eventType: "repeat_client",
        sourceId: args.orderId,
      });
    }

    // Re-evaluate badges and skills after the new completion
    await ctx.scheduler.runAfter(0, internal.progression.evaluateBadges, {
      userId: order.freelancerId,
    });
    await ctx.scheduler.runAfter(0, internal.progression.aggregateSkills, {
      userId: order.freelancerId,
    });

    return null;
  },
});

export const createDirectOrder = mutation({
  args: {
    freelancerId: v.id("users"),
    gigId: v.id("gigs"),
    title: v.string(),
    description: v.string(),
  },
  returns: v.id("orders"),
  handler: async (ctx, args) => {
    const clientId = await getAuthUserId(ctx);
    if (!clientId) {
      throw new Error("You must be logged in to hire a freelancer.");
    }

    // Prevent a client from hiring themselves.
    if (clientId === args.freelancerId) {
      throw new Error("You cannot hire yourself.");
    }

    assertPaymentsEnabled();

    await assertNotSuspended(ctx, clientId as Id<"users">);

    // Require email verification before placing orders.
    // This prevents fake-email signups from spamming orders and ensures all
    // transactional emails reach a real inbox.
    const clientProfile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", clientId))
      .unique();
    if (!(await isEmailVerified(ctx, clientId, clientProfile))) {
      throw new Error(
        "Please verify your email address before placing an order. " +
        "Go to your dashboard → Settings → Verify Email."
      );
    }

    // Price and delivery time come from the gig, never from the client.
    const gig = await ctx.db.get(args.gigId);
    if (!gig || (gig as { deletedAt?: number }).deletedAt) {
      throw new Error("This gig is no longer available.");
    }
    if (gig.freelancerId !== args.freelancerId) {
      throw new Error("This gig does not belong to this freelancer.");
    }
    if (!gig.isActive) {
      throw new Error("This gig is paused and cannot be hired.");
    }

    const price = gig.basePrice;
    const deliveryTime = gig.deliveryTime;

    // Keep the order limits applied to the gig's values.
    if (!Number.isFinite(price) || price < 50) {
      throw new Error("Order price must be at least ₹50.");
    }
    if (price > 500000) {
      throw new Error("Order price cannot exceed ₹5,00,000. Contact support for larger orders.");
    }
    if (!Number.isInteger(deliveryTime) || deliveryTime < 1) {
      throw new Error("Delivery time must be at least 1 day.");
    }
    if (deliveryTime > 365) {
      throw new Error("Delivery time cannot exceed 365 days.");
    }

    const freelancerProfile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.freelancerId))
      .unique();

    if (freelancerProfile?.isSuspended) {
      throw new Error("This freelancer account is suspended and cannot be hired.");
    }
    if (freelancerProfile?.deletedAt) {
      throw new Error("This freelancer account is no longer available.");
    }
    if (!freelancerProfile?.isPayoutReady) {
      throw new Error(
        "This freelancer is still completing Razorpay payout verification and cannot be hired yet."
      );
    }

    const platformFee = computePlatformFee(price);
    const freelancerPayout = computeFreelancerPayout(price);

    const orderId = await ctx.db.insert("orders", {
      clientId,
      freelancerId: args.freelancerId,
      gigId: args.gigId,
      title: args.title,
      description: args.description,
      price,
      platformFee,
      freelancerPayout,
      deliveryTime,
      status: "pending_payment",
    });

    await ctx.db.insert("activityLogs", {
      action: "Direct Order Created",
      details: `Direct order created for gig. Price: \u20b9${price}`,
      userId: clientId,
      timestamp: Date.now(),
      relatedId: orderId,
    });

    // An abandoned checkout must not block the gig forever. The job is a no-op
    // once the order is paid or otherwise moved on (see the mutation below).
    await ctx.scheduler.runAfter(
      PENDING_PAYMENT_TIMEOUT_MS,
      internal.projects.expirePendingPaymentOrder,
      { orderId }
    );

    return orderId;
  },
});

export const submitDelivery = mutation({
  args: {
    orderId: v.id("orders"),
    message: v.string(),
    link: v.optional(v.string()),
    attachment: v.optional(v.id("_storage")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Unauthorized");
    const order = await ctx.db.get(args.orderId);
    if (!order || order.freelancerId !== userId) throw new Error("Unauthorized");

    await assertNotSuspended(ctx, userId as Id<"users">);

    // Work can only be delivered while the order is active (or after a
    // revision request). A disputed or unpaid order must not accept a delivery.
    if (!canTransitionOrder(order.status, "submitted", "freelancer")) {
      throw new Error(
        "Work can only be submitted for an active or revision-requested order."
      );
    }

    // An attachment already on this order stays valid; a new one must be owned
    // by the freelancer.
    if (
      args.attachment &&
      !(order.deliverables ?? []).includes(args.attachment)
    ) {
      await assertOwnsUpload(ctx, userId, args.attachment, "delivery_attachment");
    }

    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "delivery_submit",
      10,
      24 * 60 * 60 * 1000,
      "You have submitted work too many times today. Please try again tomorrow."
    );

    // Validate the delivery link to prevent javascript: / data: XSS vectors.
    if (args.link !== undefined && args.link !== "") {
      const trimmed = args.link.trim();
      if (!/^https?:\/\/.+/i.test(trimmed)) {
        throw new Error("Delivery link must be a valid URL starting with http:// or https://");
      }
    }

    // Cancel any old auto-complete job before scheduling the new one, so an
    // older delivery cannot complete this newer submission.
    if (order.autoCompleteJobId) {
      try { await ctx.scheduler.cancel(order.autoCompleteJobId); } catch { /* ignore */ }
    }
    const submittedAt = Date.now();
    const jobId = await ctx.scheduler.runAfter(
      AUTO_COMPLETE_DELAY_MS,
      internal.projects.autoCompleteOrder,
      { orderId: args.orderId, submittedAt }
    );

    await transitionOrder(ctx, order, "submitted", "freelancer");
    await ctx.db.patch(args.orderId, {
      submittedAt,
      deliveryMessage: args.message,
      deliveryLink: args.link,
      deliverables: args.attachment ? [args.attachment] : undefined,
      autoCompleteJobId: jobId,
    });

    await ctx.db.insert("notifications", {
      userId: order.clientId,
      type: "order_submitted",
      message: `Freelancer has submitted work for "${order.title}". You have 3 days to review.`,
      isRead: false,
      link: "/dashboard?tab=orders",
    });

    // Send email notification to the client
    const clientUser = await ctx.db.get(order.clientId);
    if (clientUser?.email && userId) {
      const freelancerProfile = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", userId as Id<"users">))
        .unique();

      await ctx.scheduler.runAfter(
        0,
        internal.email.sendOrderSubmittedEmail,
        {
          toEmail: clientUser.email,
          toName: clientUser.email,
          orderTitle: order.title,
          freelancerName: freelancerProfile
            ? `${freelancerProfile.firstName} ${freelancerProfile.lastName}`
            : "Your freelancer",
          orderId: args.orderId,
        }
      );
    }

    return null;
  }
});

export const requestRevision = mutation({
  args: {
    orderId: v.id("orders"),
    notes: v.string(),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Unauthorized");

    const order = await ctx.db.get(args.orderId);
    if (!order || order.clientId !== userId) throw new Error("Unauthorized");

    await assertNotSuspended(ctx, userId as Id<"users">);

    // Only a submitted delivery can be revised. Without this a client could
    // escape a dispute with a revision request and then cancel for a refund.
    if (!canTransitionOrder(order.status, "revision_requested", "client")) {
      throw new Error("A revision can only be requested for a submitted delivery.");
    }

    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "revision_request",
      10,
      24 * 60 * 60 * 1000,
      "You have requested too many revisions today. Please contact support."
    );

    if ((order.revisionCount || 0) >= 2) throw new Error("Maximum revisions reached.");

    if (order.autoCompleteJobId) {
      try { await ctx.scheduler.cancel(order.autoCompleteJobId); } catch { /* ignore */ }
    }

    const newDeadline = Date.now() + (2 * 24 * 60 * 60 * 1000); // +2 days

    await transitionOrder(ctx, order, "revision_requested", "client");
    await ctx.db.patch(args.orderId, {
      revisionNotes: args.notes,
      revisionCount: (order.revisionCount || 0) + 1,
      deadline: newDeadline,
    });

    await ctx.db.insert("notifications", {
      userId: order.freelancerId,
      type: "revision_requested",
      message: `Client requested a revision for "${order.title}". You have 2 days to resubmit.`,
      isRead: false,
      link: "/dashboard?tab=orders",
    });

    return null;
  }
});

export const extendDeadline = mutation({
  args: { orderId: v.id("orders"), days: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Unauthorized");

    const order = await ctx.db.get(args.orderId);
    if (!order || order.clientId !== userId) throw new Error("Unauthorized");

    await assertNotSuspended(ctx, userId as Id<"users">);

    if (!Number.isInteger(args.days) || args.days < 1 || args.days > 30) {
      throw new Error("You can extend a deadline by 1 to 30 days.");
    }

    // Only live work can be extended, and extending must not rewrite the
    // order lifecycle state: a revision_requested order stays in revision
    // until the freelancer resubmits.
    if (order.status !== "active" && order.status !== "revision_requested") {
      throw new Error("Only an in-progress or revision-requested order can be extended.");
    }

    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "order_extend_deadline",
      10,
      60 * 60 * 1000,
      "You have extended too many deadlines in the last hour."
    );

    const currentDeadline = order.deadline || Date.now();
    const newDeadline = currentDeadline + (args.days * 24 * 60 * 60 * 1000);

    await ctx.db.patch(args.orderId, {
      deadline: newDeadline,
    });

    await ctx.db.insert("notifications", {
      userId: order.freelancerId,
      type: "deadline_extended",
      message: `The deadline for "${order.title}" was extended by ${args.days} day(s).`,
      isRead: false,
      link: "/dashboard?tab=orders",
    });

    return null;
  }
});

export const declineOrder = mutation({
  args: { orderId: v.id("orders") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Unauthorized");

    const order = await ctx.db.get(args.orderId);
    if (!order || order.freelancerId !== userId) throw new Error("Unauthorized");

    await assertNotSuspended(ctx, userId as Id<"users">);

    // Only a funded order with nothing delivered can be declined, so the
    // freelancer cannot take money for work already handed over.
    const fundedPayment = await findFundedPayment(ctx, args.orderId);
    if (!fundedPayment) {
      throw new Error("Only an order with a funded payment can be declined.");
    }
    const hasDelivery =
      order.submittedAt !== undefined ||
      order.deliveredAt !== undefined ||
      order.deliveryMessage !== undefined ||
      order.deliveryLink !== undefined ||
      (order.deliverables?.length ?? 0) > 0;
    if (hasDelivery) {
      throw new Error("This order already has a delivery and cannot be declined.");
    }

    // The state machine only allows an active order to be declined, so a
    // second decline cannot start a second refund.
    await transitionOrder(ctx, order, "cancelled", "freelancer");
    if (order.projectId) await ctx.db.patch(order.projectId, { status: "cancelled" });

    await ctx.scheduler.runAfter(
      0,
      internal.paymentActions.refundPaymentForDispute,
      { orderId: args.orderId }
    );

    await ctx.db.insert("notifications", {
      userId: order.clientId,
      type: "order_cancelled",
      message: `The freelancer declined order "${order.title}". Your payment is being refunded.`,
      isRead: false,
      link: "/dashboard?tab=orders",
    });

    const clientUser = await ctx.db.get(order.clientId);
    if (clientUser?.email) {
      await ctx.scheduler.runAfter(0, internal.email.sendOrderCancelledEmail, {
        toEmail: clientUser.email,
        toName: clientUser.email,
        orderTitle: order.title,
        refunded: true,
      });
    }

    return null;
  },
});

export const cancelLateOrder = mutation({
  args: { orderId: v.id("orders") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Unauthorized");

    const order = await ctx.db.get(args.orderId);
    if (!order || order.clientId !== userId) throw new Error("Unauthorized");

    await assertNotSuspended(ctx, userId as Id<"users">);

    // Late cancellation returns the client's money, so it may only interrupt
    // work that is still in progress. A delivered, disputed or finalised order
    // has to go through approval or support instead of a unilateral refund.
    if (order.status !== "active" && order.status !== "revision_requested") {
      throw new Error("Only an in-progress order can be cancelled for lateness.");
    }

    const gracePeriodEnd = (order.deadline || 0) + (24 * 60 * 60 * 1000);
    if (Date.now() < gracePeriodEnd) {
      throw new Error("Grace period (24h) has not ended yet. Cannot cancel.");
    }

    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "order_cancel",
      5,
      24 * 60 * 60 * 1000,
      "You have cancelled too many orders today. Please contact support."
    );

    await transitionOrder(ctx, order, "cancelled", "client");
    if (order.projectId) await ctx.db.patch(order.projectId, { status: "cancelled" });

    // Trigger Razorpay refund so the client's escrow funds are returned.
    // Previously the order was marked "cancelled" in the DB but the money stayed
    // locked in Razorpay indefinitely. Now we schedule the same refund path used
    // by admin dispute resolution (resolved_refund).
    await ctx.scheduler.runAfter(
      0,
      internal.paymentActions.refundPaymentForDispute,
      { orderId: args.orderId }
    );

    await ctx.db.insert("notifications", {
      userId: order.freelancerId,
      type: "order_cancelled",
      message: `Order "${order.title}" was cancelled because it passed its deadline. The client has been refunded.`,
      isRead: false,
      link: "/dashboard?tab=orders",
    });

    const freelancerUser = await ctx.db.get(order.freelancerId);
    if (freelancerUser?.email) {
      await ctx.scheduler.runAfter(0, internal.email.sendOrderCancelledEmail, {
        toEmail: freelancerUser.email,
        toName: freelancerUser.email,
        orderTitle: order.title,
        refunded: true,
      });
    }

    return null;
  }
});

/**
 * Cancels an order whose checkout was never completed.
 *
 * Scheduled when the order is created. It is deliberately idempotent and
 * deferential: it only touches an order that is still `pending_payment` and has
 * no money attached, so a late/slow payment, a deleted order, or any order that
 * has moved on to active/completed/disputed/cancelled is left exactly as is.
 */
export const expirePendingPaymentOrder = internalMutation({
  args: { orderId: v.id("orders") },
  returns: v.union(v.literal("expired"), v.literal("skipped")),
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);
    if (!order || order.deletedAt || order.status !== "pending_payment") {
      return "skipped" as const;
    }

    // Belt and braces for a payment that landed as the job fired: a captured
    // payment id or any funded/releasing/released row means the client paid and
    // the order must never be cancelled out from under the escrow.
    const payments = await ctx.db
      .query("payments")
      .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
      .collect();
    if (
      payments.some(
        (payment) =>
          (payment.status !== "pending" && payment.status !== "failed") ||
          (payment.status !== "failed" && Boolean(payment.razorpayPaymentId))
      )
    ) {
      return "skipped" as const;
    }

    await transitionOrder(ctx, order, "cancelled", "system");

    // Free the held proposal: the client can accept it (or another one) again
    // instead of the project being permanently blocked by the cancelled order.
    if (order.projectId) {
      const proposal = await ctx.db
        .query("proposals")
        .withIndex("by_project_and_freelancer", (q) =>
          q.eq("projectId", order.projectId!).eq("freelancerId", order.freelancerId)
        )
        .first();
      if (proposal?.status === "payment_pending") {
        await ctx.db.patch(proposal._id, { status: "pending" });
      }
    }

    await ctx.db.insert("notifications", {
      userId: order.clientId,
      type: "order_expired",
      message: `Payment for "${order.title}" was not completed within ${PENDING_PAYMENT_TIMEOUT_HOURS} hours, so the order was cancelled. Accept a proposal again when you are ready to pay.`,
      isRead: false,
      link: "/dashboard?tab=orders",
    });
    await ctx.db.insert("notifications", {
      userId: order.freelancerId,
      type: "order_expired",
      message: `Order "${order.title}" was cancelled because the client did not complete payment within ${PENDING_PAYMENT_TIMEOUT_HOURS} hours. Nothing was charged and you can be hired again.`,
      isRead: false,
      link: "/dashboard?tab=orders",
    });

    await ctx.db.insert("activityLogs", {
      action: "Order Expired",
      details: `Unpaid order ${order._id} cancelled after ${PENDING_PAYMENT_TIMEOUT_HOURS} hours.`,
      userId: order.clientId,
      timestamp: Date.now(),
      relatedId: order._id,
    });

    return "expired" as const;
  },
});

export const autoCompleteOrder = internalMutation({
  // `submittedAt` is optional so jobs scheduled before this change still run;
  // for those, completion requires a delivery that is at least 3 days old.
  args: { orderId: v.id("orders"), submittedAt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const order = await ctx.db.get(args.orderId);
    if (!order) return;
    if (normalizeOrderStatus(order.status) !== "submitted") return;

    if (args.submittedAt !== undefined) {
      // Ignore a job scheduled for an older delivery.
      if (order.submittedAt !== args.submittedAt) return;
    } else {
      const deliveredAt = order.submittedAt ?? order.deliveredAt;
      if (!deliveredAt || Date.now() - deliveredAt < AUTO_COMPLETE_DELAY_MS) return;
    }

    // Automatic completion releases escrow, so a funded payment is required.
    const fundedPayment = await findFundedPayment(ctx, args.orderId);
    if (!fundedPayment) {
      console.warn(
        `[autoComplete] Order ${args.orderId} has no funded payment; skipping completion.`
      );
      return;
    }

    if (!canTransitionOrder(order.status, "completed", "system")) return;

    await transitionOrder(ctx, order, "completed", "system");
    await ctx.db.patch(args.orderId, {
      completedAt: Date.now(),
    });
    if (order.projectId) {
      await ctx.db.patch(order.projectId, { status: "completed" });
    }
      // The freelancer is notified by `payments.markAsReleased` after the
      // transfer succeeds; the client (who took no action) learns that the
      // review window closed.
      await ctx.db.insert("notifications", {
        userId: order.clientId,
        type: "order_completed",
        message: `Order "${order.title}" was completed automatically after the review window.`,
        isRead: false,
        link: "/dashboard?tab=orders",
      });

      // Actually trigger the Razorpay transfer so funds reach the freelancer.
      // Without this call the DB showed "completed" but Razorpay never paid anyone.
      await ctx.scheduler.runAfter(
        0,
        internal.paymentActions.releaseEscrowForDispute,
        { orderId: args.orderId }
      );
  },
});
