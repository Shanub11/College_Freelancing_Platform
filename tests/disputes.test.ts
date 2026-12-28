import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * Dispute + support ticket lifecycle: parties open, admins see one unified
 * queue, resolve, and order-originated contact messages are traceable.
 */

const modules = import.meta.glob("../convex/**/*.ts");
const originalBrevoKey = process.env.BREVO_API_KEY;

beforeEach(() => delete process.env.BREVO_API_KEY);
afterEach(() => {
  if (originalBrevoKey !== undefined) process.env.BREVO_API_KEY = originalBrevoKey;
  vi.restoreAllMocks();
});

type Harness = ReturnType<typeof convexTest>;

async function drain(t: Harness) {
  for (let i = 0; i < 2; i++) {
    await new Promise((resolve) => setTimeout(resolve, 30));
    await t.finishInProgressScheduledFunctions();
  }
}

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function seedAdmin(t: Harness, email: string) {
  const userId = await seedUser(t, email);
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType: "admin",
      firstName: "Admin",
      lastName: "User",
      isVerified: true,
      totalReviews: 0,
      isAdmin: true,
    })
  );
  return userId;
}

async function seedOrder(t: Harness, clientId: any, freelancerId: any) {
  return await t.run((ctx) =>
    ctx.db.insert("orders", {
      clientId,
      freelancerId,
      title: "Landing page build",
      description: "Build a marketing landing page",
      price: 1000,
      deliveryTime: 3,
      status: "active",
    })
  );
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|test-session` });
}

describe("disputes and support tickets", () => {
  it("lets an order party open a dispute that lands in the admin queue", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "client@college.edu");
    const freelancerId = await seedUser(t, "freelancer@college.edu");
    const adminId = await seedAdmin(t, "admin@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId);

    const disputeId = await asUser(t, clientId).mutation(api.disputes.openDispute, {
      orderId,
      reason: "The delivered page is missing the checkout section we agreed on.",
      amount: 400,
    });
    // Opening a ticket also queues the ops alert email; settle it before the
    // next database call so the zero-delay job cannot overlap a transaction.
    await drain(t);

    const dispute = await t.run((ctx) => ctx.db.get(disputeId));
    expect(dispute!.orderId).toBe(orderId);
    expect(dispute!.creatorId).toBe(clientId);
    expect(dispute!.amount).toBe(400);
    expect(dispute!.status).toBe("open");

    const order = await t.run((ctx) => ctx.db.get(orderId));
    expect(order!.status).toBe("disputed");

    const queue = await asUser(t, adminId).query(api.disputes.getOpenTickets, {});
    expect(queue.disputes.map((d) => d._id)).toContain(disputeId);
    const queued = queue.disputes.find((d) => d._id === disputeId)!;
    expect(queued.amount).toBe(400);
    expect(queued.order!.title).toBe("Landing page build");

    // The disputing client sees the ticket itself on the order card, not just
    // the order status the dispute flipped.
    const clientOrders = await asUser(t, clientId).query(api.projects.getMyClientOrders, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    const card = clientOrders.page.find((order: any) => order._id === orderId)!;
    expect(card.dispute).toMatchObject({ status: "open", amount: 400 });

    // The counterparty is told support is involved.
    const notes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", freelancerId))
        .collect()
    );
    expect(notes.some((row) => row.type === "dispute_opened")).toBe(true);
  });

  it("rejects non-parties, duplicate disputes and invalid amounts", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "client2@college.edu");
    const freelancerId = await seedUser(t, "freelancer2@college.edu");
    const strangerId = await seedUser(t, "stranger@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId);

    await expect(
      asUser(t, strangerId).mutation(api.disputes.openDispute, {
        orderId,
        reason: "I want to dispute an order that is not mine at all.",
        amount: 100,
      })
    ).rejects.toThrow(/not part of this order/i);

    await expect(
      asUser(t, clientId).mutation(api.disputes.openDispute, {
        orderId,
        reason: "This amount is larger than the whole order value.",
        amount: 5000,
      })
    ).rejects.toThrow(/cannot exceed/i);

    await asUser(t, clientId).mutation(api.disputes.openDispute, {
      orderId,
      reason: "The work was not delivered as specified in the brief.",
      amount: 250,
    });
    await drain(t);

    await expect(
      asUser(t, freelancerId).mutation(api.disputes.openDispute, {
        orderId,
        reason: "Opening a second dispute on the same order should fail.",
        amount: 100,
      })
    ).rejects.toThrow(/already open/i);
  });

  it("refunds the client, cancels the order and shows the outcome on the card", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "refund-client@college.edu");
    const freelancerId = await seedUser(t, "refund-freelancer@college.edu");
    const adminId = await seedAdmin(t, "refund-admin@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId);

    const disputeId = await asUser(t, clientId).mutation(api.disputes.openDispute, {
      orderId,
      reason: "The delivered files do not match the agreed scope at all.",
      amount: 600,
    });
    await drain(t);

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_refund",
      notes: "Refund approved after reviewing the delivery.",
    });

    // Order state follows the resolution, and the refund job is queued through
    // the existing payment path rather than a parallel one.
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("cancelled");
    const jobs = await t.run((ctx) =>
      (ctx.db as any).system.query("_scheduled_functions").collect()
    );
    expect(jobs.some((job: any) => String(job.name).includes("refundPaymentForDispute"))).toBe(
      true
    );

    // It leaves the open queue…
    const queue = await asUser(t, adminId).query(api.disputes.getOpenTickets, {});
    expect(queue.disputes.map((d) => d._id)).not.toContain(disputeId);

    // …and the client can see how it ended.
    const orders = await asUser(t, clientId).query(api.projects.getMyClientOrders, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(orders.page.find((order: any) => order._id === orderId)!.dispute).toMatchObject({
      status: "resolved_refund",
      amount: 600,
    });

    const outcome = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", clientId))
        .collect()
    );
    expect(outcome.some((row) => row.type === "dispute_resolved")).toBe(true);

    // Consume the queued payment job so it cannot fire after the test ends.
    // This fixture has no Razorpay payment row, so the action rejects; that
    // path is covered by the payment tests, and the assertion above is about
    // scheduling through the existing payment pipeline.
    await drain(t).catch(() => {});
  });

  it("releases the escrow to the freelancer and completes the order", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "release-client@college.edu");
    const freelancerId = await seedUser(t, "release-freelancer@college.edu");
    const adminId = await seedAdmin(t, "release-admin@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId);

    const disputeId = await asUser(t, freelancerId).mutation(api.disputes.openDispute, {
      orderId,
      reason: "The client stopped responding after the delivery was submitted.",
      amount: 1000,
    });
    await drain(t);

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_release",
      notes: "Delivery matches the brief; releasing the escrow.",
    });

    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("completed");
    const jobs = await t.run((ctx) =>
      (ctx.db as any).system.query("_scheduled_functions").collect()
    );
    expect(jobs.some((job: any) => String(job.name).includes("releaseEscrowForDispute"))).toBe(
      true
    );

    const orders = await asUser(t, freelancerId).query(api.projects.getMyFreelancerOrders, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    expect(orders.page.find((order: any) => order._id === orderId)!.dispute).toMatchObject({
      status: "resolved_release",
      amount: 1000,
    });

    // Consume the queued payout job (see the refund test for why it rejects).
    await drain(t).catch(() => {});
  });

  it("restricts the queue and resolution to admins and records the outcome", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "client3@college.edu");
    const freelancerId = await seedUser(t, "freelancer3@college.edu");
    const adminId = await seedAdmin(t, "admin3@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId);
    const disputeId = await asUser(t, clientId).mutation(api.disputes.openDispute, {
      orderId,
      reason: "Deliverable quality does not match the agreed scope.",
      amount: 300,
    });
    await drain(t);

    await expect(
      asUser(t, clientId).query(api.disputes.getOpenTickets, {})
    ).rejects.toThrow(/admin/i);
    await expect(
      asUser(t, clientId).mutation(api.disputes.resolveDispute, {
        disputeId,
        resolution: "resolved_general",
        notes: "Not an admin.",
      })
    ).rejects.toThrow(/admin/i);

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_general",
      notes: "Both parties agreed to close the ticket.",
    });

    const resolved = await t.run((ctx) => ctx.db.get(disputeId));
    expect(resolved!.status).toBe("resolved_general");
    expect(resolved!.resolvedBy).toBe(adminId);
    expect(resolved!.resolutionNotes).toMatch(/agreed/);
    expect(typeof resolved!.resolvedAt).toBe("number");

    const queue = await asUser(t, adminId).query(api.disputes.getOpenTickets, {});
    expect(queue.disputes.map((d) => d._id)).not.toContain(disputeId);

    const logs = await t.run((ctx) =>
      ctx.db.query("activityLogs").withIndex("by_user", (q) => q.eq("userId", adminId)).collect()
    );
    expect(logs.some((row) => row.action === "Dispute Resolved")).toBe(true);
    await drain(t);
  });

  it("closes a ticket without moving escrow and hands the order back to the parties", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "dismiss-client@college.edu");
    const freelancerId = await seedUser(t, "dismiss-freelancer@college.edu");
    const adminId = await seedAdmin(t, "dismiss-admin@college.edu");

    // A delivered, funded order: the freelancer has submitted work and the
    // client's money is still held.
    const orderId = await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId,
        freelancerId,
        title: "Landing page build",
        description: "Build a marketing landing page",
        price: 1000,
        deliveryTime: 3,
        status: "submitted",
        submittedAt: Date.now(),
        deliveryMessage: "Here is the finished page and its source.",
      })
    );
    const paymentId = await t.run((ctx) =>
      ctx.db.insert("payments", {
        orderId,
        razorpayOrderId: "order_dismiss_1",
        amount: 1000,
        status: "funded",
      })
    );

    const disputeId = await asUser(t, clientId).mutation(api.disputes.openDispute, {
      orderId,
      reason: "We sorted this out in chat; the delivery is fine after all.",
      amount: 1000,
    });
    await drain(t);
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("disputed");

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_general",
      notes: "Both parties confirmed the work is accepted; no money moves.",
    });

    // The order is usable again rather than stuck at "disputed": the client
    // can approve the delivery, so the held escrow is not stranded.
    const restored = await t.run((ctx) => ctx.db.get(orderId));
    expect(restored!.status).toBe("submitted");
    expect(restored!.deliveryMessage).toMatch(/finished page/);
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("funded");

    // No refund or release job was queued for a dismissal.
    const jobs = await t.run((ctx) =>
      (ctx.db as any).system.query("_scheduled_functions").collect()
    );
    expect(
      jobs.some(
        (job: any) =>
          String(job.name).includes("refundPaymentForDispute") ||
          String(job.name).includes("releaseEscrowForDispute")
      )
    ).toBe(false);

    // Both parties learn the outcome, and the ticket cannot be resolved twice.
    const clientNotes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", clientId))
        .collect()
    );
    const freelancerNotes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", freelancerId))
        .collect()
    );
    expect(clientNotes.some((row) => row.type === "dispute_resolved")).toBe(true);
    expect(freelancerNotes.some((row) => row.type === "dispute_resolved")).toBe(true);

    await expect(
      asUser(t, adminId).mutation(api.disputes.resolveDispute, {
        disputeId,
        resolution: "resolved_refund",
        notes: "Trying to resolve the same ticket again.",
      })
    ).rejects.toThrow(/already resolved/i);

    // The order card shows how it ended, not a permanent "Disputed" badge.
    const orders = await asUser(t, clientId).query(api.projects.getMyClientOrders, {
      paginationOpts: { numItems: 10, cursor: null },
    });
    const card = orders.page.find((order: any) => order._id === orderId)!;
    expect(card.status).toBe("submitted");
    expect(card.dispute).toMatchObject({ status: "resolved_general" });

    await drain(t).catch(() => {});
  });

  it("keeps an unpaid order at pending_payment when a legacy dispute is dismissed", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "unpaid-client@college.edu");
    const freelancerId = await seedUser(t, "unpaid-freelancer@college.edu");
    const adminId = await seedAdmin(t, "unpaid-admin@college.edu");
    const orderId = await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId,
        freelancerId,
        title: "Landing page build",
        description: "Build a marketing landing page",
        price: 1000,
        deliveryTime: 3,
        status: "disputed",
      })
    );
    // A dispute opened before the order stored its previous status has no
    // `statusBeforeDispute`, so the old fallback guess still applies.
    const disputeId = await t.run((ctx) =>
      ctx.db.insert("disputes", {
        orderId,
        creatorId: clientId,
        reason: "Opened in error before the payment was completed.",
        description: "Opened in error before the payment was completed.",
        status: "open",
      })
    );

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_general",
      notes: "No escrow exists for this order yet; closing the ticket.",
    });

    // Nothing was ever paid, so the order must not pretend to be active.
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("pending_payment");
    await drain(t);
  });

  it("ties an order dispute to the order's project, not a supplied projectId", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "project-tie-client@college.edu");
    const freelancerId = await seedUser(t, "project-tie-freelancer@college.edu");
    const makeProject = (title: string) =>
      t.run((ctx) =>
        ctx.db.insert("projectRequests", {
          clientId,
          title,
          description: "A long enough project description for the test",
          category: "dev",
          deadline: Date.now() + 7 * 24 * 60 * 60 * 1000,
          skills: [],
          status: "open",
          proposalCount: 0,
        })
      );
    const orderProjectId = await makeProject("Order project");
    const otherProjectId = await makeProject("Other project");
    const orderId = await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId,
        freelancerId,
        projectId: orderProjectId,
        title: "Landing page build",
        description: "Build a marketing landing page",
        price: 1000,
        deliveryTime: 3,
        status: "active",
      })
    );

    const disputeId = await asUser(t, clientId).mutation(api.disputes.openDispute, {
      orderId,
      projectId: otherProjectId,
      reason: "The delivered page does not match the order brief.",
      amount: 300,
    });
    await drain(t);

    const dispute = (await t.run((ctx) => ctx.db.get(disputeId)))!;
    expect(dispute.projectId).toBe(orderProjectId);
    expect((await t.run((ctx) => ctx.db.get(orderProjectId)))!.status).toBe(
      "disputed"
    );
    expect((await t.run((ctx) => ctx.db.get(otherProjectId)))!.status).toBe("open");
  });

  it("shows an order-originated support message in the same admin queue", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "client4@college.edu");
    const freelancerId = await seedUser(t, "freelancer4@college.edu");
    const adminId = await seedAdmin(t, "admin4@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId);

    const messageId = await asUser(t, clientId).mutation(api.contact.submitContactForm, {
      name: "Client Four",
      email: "client4@college.edu",
      subject: "Payment & Billing",
      message: "I need help with the escrow payment on this order, please advise.",
      projectId: "project-ref-1",
      orderId: String(orderId),
      source: "dashboard",
    });

    const queue = await asUser(t, adminId).query(api.disputes.getOpenTickets, {});
    const support = queue.support.find((ticket) => ticket._id === messageId)!;
    expect(support).toBeTruthy();
    expect(support.orderId).toBe(String(orderId));
    expect(support.projectId).toBe("project-ref-1");

    await asUser(t, adminId).mutation(api.contact.updateContactStatus, {
      messageId,
      status: "resolved",
      adminNote: "Answered by email.",
    });

    const after = await asUser(t, adminId).query(api.disputes.getOpenTickets, {});
    expect(after.support.map((ticket) => ticket._id)).not.toContain(messageId);
    await drain(t);
  });
});
