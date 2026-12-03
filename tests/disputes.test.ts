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
