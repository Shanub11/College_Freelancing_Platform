import { v } from "convex/values";
import { mutation, query, MutationCtx } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { enforceRateLimit } from "./rateLimiter";
import { assertNotSuspended } from "./lib/accountStatus";

export const submitReview = mutation({
  args: {
    orderId: v.id("orders"),
    rating: v.number(),
    comment: v.string(),
  },
  returns: v.id("reviews"),
  handler: async (ctx, args) => {
    const authUserId = await getAuthUserId(ctx);
    if (!authUserId) throw new Error("Unauthorized");
    const userId = authUserId as Id<"users">;

    await assertNotSuspended(ctx, userId);

    await enforceRateLimit(
      ctx,
      userId,
      "review_submit",
      10,
      24 * 60 * 60 * 1000,
      "You have submitted too many reviews today."
    );

    // Validate rating range server-side.
    // v.number() only checks type — without this a client could submit
    // rating: 999 and permanently corrupt a freelancer's average.
    if (
      args.rating < 1 ||
      args.rating > 5 ||
      !Number.isInteger(args.rating)
    ) {
      throw new Error("Rating must be a whole number between 1 and 5.");
    }

    // Comment length guard
    if (args.comment.trim().length < 5) {
      throw new Error("Review comment must be at least 5 characters.");
    }
    if (args.comment.length > 1000) {
      throw new Error("Review comment must be 1000 characters or fewer.");
    }

    const order = await ctx.db.get(args.orderId);
    if (!order) throw new Error("Order not found");

    if (order.status !== "completed") {
      throw new Error("Can only review completed orders");
    }

    const isClient = order.clientId === userId;
    const isFreelancer = order.freelancerId === userId;

    if (!isClient && !isFreelancer) {
      throw new Error("You are not part of this order");
    }

    const revieweeId = isClient ? order.freelancerId : order.clientId;

    // Check if already reviewed
    const existingReview = await ctx.db
      .query("reviews")
      .withIndex("by_order", (q) => q.eq("orderId", args.orderId))
      .filter((q) => q.eq(q.field("reviewerId"), userId))
      .first();

    if (existingReview) {
      throw new Error("You have already submitted a review for this order");
    }

    // Insert the review. Initially hidden (isPublic: false) for double-blind mechanism
    const reviewId = await ctx.db.insert("reviews", {
      orderId: args.orderId,
      reviewerId: userId,
      revieweeId: revieweeId,
      rating: args.rating,
      comment: args.comment,
      isPublic: false,
    });

    // Check if the other party has also reviewed
    const otherReview = await ctx.db
      .query("reviews")
      .withIndex("by_order", (q) => q.eq("orderId", args.orderId))
      .filter((q) => q.eq(q.field("reviewerId"), revieweeId))
      .first();

    // If both have reviewed, make both public and update profiles
    if (otherReview) {
      await ctx.db.patch(reviewId, { isPublic: true });
      await ctx.db.patch(otherReview._id, { isPublic: true });

      // Update profiles with new ratings
      await updateProfileRating(ctx, userId);
      await updateProfileRating(ctx, revieweeId);

      if (order.gigId) {
        await updateGigRating(ctx, order.gigId);
      }

      // ── Progression: Award XP for 5-star review ──
      // Only triggers when the client's review is 5 stars and the order is verified.
      // isClient check: only the client's review earns XP for the freelancer.
      if (isClient && args.rating === 5) {
        await ctx.scheduler.runAfter(0, internal.progression.awardXp, {
          userId: revieweeId,
          eventType: "five_star_review",
          sourceId: args.orderId,
        });
      }

      // Re-evaluate badges with updated rating stats
      await ctx.scheduler.runAfter(0, internal.progression.evaluateBadges, {
        userId: revieweeId,
      });
    }

    // Reveal notifications only once both sides have reviewed, so the
    // double-blind rule (each side writes before seeing the other) holds.
    // Each party learns about the review they received; nobody is notified
    // about their own submission. The earlier reviewer is `otherReview`'s
    // author, and the current submitter receives that earlier review now.
    if (otherReview) {
      await ctx.db.insert("notifications", {
        userId: revieweeId,
        type: "review_received",
        message: `You received a ${args.rating}/5 review from the ${
          isClient ? "client" : "freelancer"
        } on "${order.title}".`,
        isRead: false,
        link: "/dashboard?tab=profile",
      });

      // The submitter just received the earlier review as well.
      const otherReviewerIsClient = otherReview.reviewerId === order.clientId;
      await ctx.db.insert("notifications", {
        userId: userId,
        type: "review_received",
        message: `You received a ${otherReview.rating}/5 review from the ${
          otherReviewerIsClient ? "client" : "freelancer"
        } on "${order.title}".`,
        isRead: false,
        link: "/dashboard?tab=profile",
      });
    }

    // Log activity
    await ctx.db.insert("activityLogs", {
      action: "Review Submitted",
      details: `User ${userId} submitted a review for order ${args.orderId}`,
      userId,
      timestamp: Date.now(),
      relatedId: args.orderId,
    });

    return reviewId;
  },
});

async function updateProfileRating(ctx: MutationCtx, userId: Id<"users">) {
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();

  if (!profile) return;

  // Cap at 1000 to avoid unbounded scans. At 1000 reviews the
  // average is statistically stable. Use take() instead of collect() so
  // Convex does not read tens of thousands of rows on popular freelancers.
  const publicReviews = await ctx.db
    .query("reviews")
    .withIndex("by_reviewee", (q) => q.eq("revieweeId", userId))
    .filter((q) => q.eq(q.field("isPublic"), true))
    .take(1000);

  if (publicReviews.length > 0) {
    const sum = publicReviews.reduce((acc: number, r: any) => acc + r.rating, 0);
    const averageRating = sum / publicReviews.length;
    await ctx.db.patch(profile._id, {
      averageRating,
      totalReviews: publicReviews.length,
    });
  }
}

async function updateGigRating(ctx: MutationCtx, gigId: Id<"gigs">) {
  // Cap at 500 to prevent unbounded scans on popular gigs.
  const orders = await ctx.db
    .query("orders")
    .withIndex("by_gig", (q) => q.eq("gigId", gigId))
    .take(500);

  let sum = 0;
  let count = 0;

  for (const order of orders) {
    const review = await ctx.db
      .query("reviews")
      .withIndex("by_order", (q) => q.eq("orderId", order._id))
      .filter((q) => q.eq(q.field("isPublic"), true))
      .filter((q) => q.eq(q.field("reviewerId"), order.clientId))
      .first();

    if (review) {
      sum += review.rating;
      count++;
    }
  }

  if (count > 0) {
    await ctx.db.patch(gigId, {
      averageRating: sum / count,
    });
  }
}

export const getOrderReviews = query({
  args: { orderId: v.id("orders") },
  returns: v.array(
    v.object({
      _id: v.id("reviews"),
      _creationTime: v.number(),
      orderId: v.id("orders"),
      reviewerId: v.id("users"),
      revieweeId: v.id("users"),
      rating: v.number(),
      comment: v.string(),
      isPublic: v.boolean(),
    })
  ),
  handler: async (ctx, args) => {
    // Require authentication. Reviews reveal order participants.
    // Public review display (e.g. freelancer profile page) should use
    // getPublicReviewsForUser instead, which only returns isPublic: true rows.
    const userId = await getAuthUserId(ctx) as Id<"users"> | null;
    if (!userId) return [];

    const reviews = await ctx.db
      .query("reviews")
      .withIndex("by_order", (q) => q.eq("orderId", args.orderId))
      .collect();

    // Only participants of this order may view its reviews.
    // Fetch the order to check — if it doesn't exist, return empty.
    const order = await ctx.db.get(args.orderId);
    if (!order) return [];
    if (order.clientId !== userId && order.freelancerId !== userId) {
      return [];
    }

    // Safe retrieval: Hide content for other's non-public review
    return reviews.map((r) => {
      if (r.isPublic || r.reviewerId === userId) return r;
      return { ...r, rating: 0, comment: "Hidden until both parties review.", isHidden: true };
    });
  },
});
