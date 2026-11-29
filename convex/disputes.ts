import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import { enforceRateLimit } from "./rateLimiter";
import { Id } from "./_generated/dataModel";
import { requireAdmin } from "./adminHelpers";

export const openDispute = mutation({
  args: {
    projectId: v.optional(v.id("projectRequests")),
    orderId: v.optional(v.id("orders")),
    reason: v.string(),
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
      
      const existingDispute = await ctx.db
        .query("disputes")
        .withIndex("by_orderId", (q) => q.eq("orderId", args.orderId))
        .filter((q) => q.eq(q.field("status"), "open"))
        .first();

      if (existingDispute) throw new Error("A dispute is already open for this order");
      
      const disputeId = await ctx.db.insert("disputes", {
        projectId: args.projectId || order.projectId,
        orderId: args.orderId,
        creatorId: userId,
        reason: args.reason,
        description: args.reason,
        status: "open",
      });

      await ctx.db.patch(args.orderId, { status: "disputed" });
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

export const getOpenDisputes = query({
  handler: async (ctx) => {
    await requireAdmin(ctx);

    const disputes = await ctx.db
      .query("disputes")
      .withIndex("by_status", (q) => q.eq("status", "open"))
      .take(100);

    return Promise.all(disputes.map(async (d) => {
      let project = null;
      let order = null;
      if (d.projectId) {
        project = await ctx.db.get(d.projectId);
      }
      if (d.orderId) {
        order = await ctx.db.get(d.orderId);
      }
      const creatorProfile = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", d.creatorId))
        .unique();
      return { 
        ...d, 
        project, 
        order,
        creatorName: creatorProfile ? `${creatorProfile.firstName} ${creatorProfile.lastName}` : "Unknown"
      };
    }));
  }
});

export const resolveDispute = mutation({
  args: {
    disputeId: v.id("disputes"),
    resolution: v.union(v.literal("resolved_refund"), v.literal("resolved_release"), v.literal("resolved_general")),
    notes: v.string(),
  },
  returns: v.id("disputes"),
  handler: async (ctx, args) => {
    const adminId = await requireAdmin(ctx);

    const dispute = await ctx.db.get(args.disputeId);
    if (!dispute) throw new Error("Dispute not found");

    if (dispute.status !== "open") throw new Error("Dispute is already resolved");

    await ctx.db.patch(args.disputeId, {
      status: args.resolution,
      resolutionNotes: args.notes,
      resolvedBy: adminId,
      resolvedAt: Date.now(),
    });

    if (args.resolution !== "resolved_general") {
      if (dispute.projectId) {
        const projectStatus = args.resolution === "resolved_refund" ? "cancelled" : "completed";
        await ctx.db.patch(dispute.projectId, { status: projectStatus });
      }
      if (dispute.orderId) {
        const orderStatus = args.resolution === "resolved_refund" ? "cancelled" : "completed";
        await ctx.db.patch(dispute.orderId, { status: orderStatus });

        if (args.resolution === "resolved_release") {
          await ctx.scheduler.runAfter(
            0,
            internal.paymentActions.releaseEscrowForDispute,
            { orderId: dispute.orderId }
          );
        }

        if (args.resolution === "resolved_refund") {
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
      args.resolution === "resolved_refund"
        ? "Refund issued to the client"
        : args.resolution === "resolved_release"
          ? "Funds released to the freelancer"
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
      details: `Dispute ${args.disputeId} resolved as ${args.resolution}. Notes: ${args.notes}`,
      userId: adminId,
      timestamp: Date.now(),
      relatedId: dispute.projectId || args.disputeId,
    });

    return args.disputeId;
  },
});
