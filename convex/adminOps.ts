import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { requireAdmin } from "./adminHelpers";
import { isFinalOrderStatus, transitionOrder } from "./lib/orderState";

/**
 * Admin operations the panel previously lacked:
 *  - user directory with search and suspend/reactivate
 *  - order-level refund / release (not only via a dispute)
 *  - a moderation queue for gigs and projects
 */

export const listUsers = query({
  args: { search: v.optional(v.string()) },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const term = (args.search || "").trim().toLowerCase();
    const profiles = await ctx.db.query("profiles").take(1000);

    const enriched = await Promise.all(
      profiles.map(async (profile) => {
        const user = await ctx.db.get(profile.userId);
        return {
          profileId: profile._id,
          userId: profile.userId,
          firstName: profile.firstName,
          lastName: profile.lastName,
          userType: profile.userType,
          email: user?.email ?? null,
          collegeName: profile.collegeName ?? null,
          isVerified: profile.isVerified,
          isAdmin: profile.isAdmin === true,
          isSuspended: profile.isSuspended === true,
          isDeleted: profile.deletedAt !== undefined,
          joinedAt: user?._creationTime ?? profile._creationTime,
          totalReviews: profile.totalReviews,
        };
      })
    );

    if (!term) return enriched.reverse().slice(0, 200);

    return enriched
      .filter((row) => {
        const haystack = [
          row.firstName,
          row.lastName,
          row.email ?? "",
          row.collegeName ?? "",
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(term);
      })
      .slice(0, 100);
  },
});

export const setUserSuspended = mutation({
  args: {
    userId: v.id("users"),
    suspended: v.boolean(),
    reason: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const adminId = await requireAdmin(ctx);

    if (args.userId === adminId) {
      throw new Error("You cannot suspend your own account.");
    }

    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    if (!profile) throw new Error("Profile not found.");
    if (profile.isAdmin) throw new Error("Admins cannot be suspended from the panel.");

    await ctx.db.patch(profile._id, { isSuspended: args.suspended });

    await ctx.db.insert("notifications", {
      userId: args.userId,
      type: "account_status",
      message: args.suspended
        ? "Your account has been suspended. Contact support@collegegig.in."
        : "Your account has been reactivated. Welcome back!",
      isRead: false,
    });

    await ctx.db.insert("activityLogs", {
      action: args.suspended ? "User Suspended" : "User Reactivated",
      details: `${args.suspended ? "Suspended" : "Reactivated"} ${profile.firstName} ${profile.lastName}${
        args.reason ? ` — ${args.reason}` : ""
      }`,
      userId: adminId,
      timestamp: Date.now(),
      relatedId: profile._id,
    });

    return null;
  },
});

export const getAdminOrders = query({
  args: {
    status: v.optional(
      v.union(
        v.literal("pending_payment"),
        v.literal("active"),
        v.literal("in_progress"),
        v.literal("submitted"),
        v.literal("delivered"),
        v.literal("revision_requested"),
        v.literal("completed"),
        v.literal("cancelled"),
        v.literal("disputed"),
        v.literal("late")
      )
    ),
  },
  handler: async (ctx, args) => {
    await requireAdmin(ctx);

    const orders = args.status
      ? await ctx.db
          .query("orders")
          .withIndex("by_status", (q) => q.eq("status", args.status!))
          .order("desc")
          .take(100)
      : await ctx.db.query("orders").order("desc").take(100);

    return Promise.all(
      orders.map(async (order) => {
        const client = await ctx.db.get(order.clientId);
        const freelancer = await ctx.db.get(order.freelancerId);
        const payments = await ctx.db
          .query("payments")
          .withIndex("by_orderId", (q) => q.eq("orderId", order._id))
          .collect();
        // Prefer the row that actually holds the money; a retried checkout can
        // leave several abandoned `pending` rows behind.
        const payment =
          payments.find((row) => row.status === "funded") ??
          payments.find((row) => row.status !== "pending") ??
          payments[payments.length - 1];

        return {
          ...order,
          clientEmail: client?.email ?? null,
          freelancerEmail: freelancer?.email ?? null,
          paymentStatus: payment?.status ?? null,
          paymentId: payment?._id ?? null,
          razorpayPaymentId: payment?.razorpayPaymentId ?? null,
        };
      })
    );
  },
});

export const adminResolveOrder = mutation({
  args: {
    orderId: v.id("orders"),
    action: v.union(v.literal("refund"), v.literal("release")),
    notes: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const adminId = await requireAdmin(ctx);

    const order = await ctx.db.get(args.orderId);
    if (!order) throw new Error("Order not found.");
    if (order.deletedAt) throw new Error("This order has been deleted.");

    const payments = await ctx.db
      .query("payments")
      .withIndex("by_orderId", (q) => q.eq("orderId", args.orderId))
      .collect();
    const payment =
      payments.find((row) => row.status === "funded") ??
      payments.find((row) => row.status !== "pending") ??
      payments[payments.length - 1];

    // Only money that is actually held in escrow can be settled. An unpaid
    // (`pending`) order must never be marked refunded/released.
    if (!payment || payment.status !== "funded" || !payment.razorpayPaymentId) {
      throw new Error("This order has no funded escrow payment to settle.");
    }

    if (order.status === "completed" || order.status === "cancelled") {
      // The order already reached the state this action targets but the money
      // never moved (a failed Razorpay call). Allow the desk to retry exactly
      // that settlement instead of leaving the escrow stuck forever.
      const isRetry =
        (args.action === "refund" && order.status === "cancelled") ||
        (args.action === "release" && order.status === "completed");
      if (!isRetry) {
        throw new Error("This order is already finalised.");
      }
    }

    // A retry on an already final order settles the money without changing the
    // status again; otherwise the admin may close any non-final funded order.
    const alreadyFinal = isFinalOrderStatus(order.status);

    if (args.action === "refund") {
      if (!alreadyFinal) {
        await transitionOrder(ctx, order, "cancelled", "admin");
      }
      await ctx.scheduler.runAfter(
        0,
        internal.paymentActions.refundPaymentForDispute,
        { orderId: args.orderId }
      );
    } else {
      if (!alreadyFinal) {
        await transitionOrder(ctx, order, "completed", "admin");
        await ctx.db.patch(args.orderId, { completedAt: Date.now() });
      }
      await ctx.scheduler.runAfter(
        0,
        internal.paymentActions.releaseEscrowForDispute,
        { orderId: args.orderId }
      );
    }

    for (const party of [order.clientId, order.freelancerId]) {
      await ctx.db.insert("notifications", {
        userId: party,
        type: "order_settled",
        message:
          args.action === "refund"
            ? `Order "${order.title}" was refunded by support.`
            : `Order "${order.title}" was completed by support and funds released.`,
        isRead: false,
        link: "/dashboard?tab=orders",
      });
    }

    await ctx.db.insert("activityLogs", {
      action: args.action === "refund" ? "Order Refunded" : "Order Force Released",
      details: `Admin ${args.action} for order ${args.orderId}${
        args.notes ? ` — ${args.notes}` : ""
      }`,
      userId: adminId,
      timestamp: Date.now(),
      relatedId: args.orderId,
    });

    return null;
  },
});

export const getModerationQueue = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);

    const gigs = await ctx.db.query("gigs").order("desc").take(100);
    const projects = await ctx.db
      .query("projectRequests")
      .order("desc")
      .take(100);

    return {
      gigs: await Promise.all(
        gigs.map(async (gig) => {
          const profile = await ctx.db
            .query("profiles")
            .withIndex("by_user", (q) => q.eq("userId", gig.freelancerId))
            .unique();
          return {
            ...gig,
            freelancerName: profile
              ? `${profile.firstName} ${profile.lastName}`
              : "Unknown",
          };
        })
      ),
      projects,
    };
  },
});

export const setGigActive = mutation({
  args: { gigId: v.id("gigs"), isActive: v.boolean() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const adminId = await requireAdmin(ctx);
    const gig = await ctx.db.get(args.gigId);
    if (!gig) throw new Error("Gig not found.");

    await ctx.db.patch(args.gigId, { isActive: args.isActive });

    await ctx.db.insert("notifications", {
      userId: gig.freelancerId,
      type: "gig_moderation",
      message: args.isActive
        ? `Your gig "${gig.title}" is live again.`
        : `Your gig "${gig.title}" was paused by our moderation team.`,
      isRead: false,
      link: "/dashboard?tab=my-gigs",
    });

    await ctx.db.insert("activityLogs", {
      action: args.isActive ? "Gig Approved" : "Gig Paused",
      details: `${args.isActive ? "Approved" : "Paused"} gig ${args.gigId}`,
      userId: adminId,
      timestamp: Date.now(),
      relatedId: args.gigId,
    });

    return null;
  },
});
