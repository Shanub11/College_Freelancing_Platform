import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";

/**
 * Abandoned checkouts: an order that stays `pending_payment` must be cancelled
 * after the timeout, the held proposal must become acceptable again, and both
 * parties must be told. A paid or otherwise-progressed order must never be
 * touched by the expiry job.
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

async function seedClient(t: Harness, email: string) {
  const userId = await seedUser(t, email);
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType: "client",
      firstName: "Client",
      lastName: "Tester",
      isVerified: false,
      totalReviews: 0,
      emailVerified: true,
    })
  );
  return userId;
}

async function seedFreelancer(t: Harness, email: string) {
  const userId = await seedUser(t, email);
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType: "freelancer",
      firstName: "Free",
      lastName: "Lancer",
      isVerified: true,
      totalReviews: 0,
      isPayoutReady: true,
      razorpayAccountId: "acc_expiry_test",
      payoutOnboardingStatus: "activated",
    })
  );
  return userId;
}

async function seedProject(t: Harness, clientId: any, freelancerId: any) {
  const projectId = await t.run((ctx) =>
    ctx.db.insert("projectRequests", {
      clientId,
      title: "Build a landing page",
      description: "A long enough description for the expiry tests",
      category: "dev",
      deadline: Date.now() + 7 * 24 * 60 * 60 * 1000,
      skills: [],
      status: "open",
      proposalCount: 1,
    })
  );
  const proposalId = await t.run((ctx) =>
    ctx.db.insert("proposals", {
      projectId,
      freelancerId,
      coverLetter: "I can build this landing page for you.",
      proposedPrice: 800,
      deliveryTime: 4,
      status: "pending",
    })
  );
  return { projectId, proposalId };
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|expiry-session` });
}

async function scheduledJobs(t: Harness) {
  return await t.run((ctx) =>
    (ctx.db as any).system.query("_scheduled_functions").collect()
  );
}

async function notesFor(t: Harness, userId: any) {
  return await t.run((ctx) =>
    ctx.db
      .query("notifications")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
  );
}

describe("abandoned checkout expiry", () => {
  it("cancels an unpaid order, frees the proposal and notifies both parties", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedClient(t, "expiry-client@college.edu");
    const freelancerId = await seedFreelancer(t, "expiry-freelancer@college.edu");
    const { projectId, proposalId } = await seedProject(t, clientId, freelancerId);

    const orderId = await asUser(t, clientId).mutation(api.proposals.acceptProposal, {
      proposalId,
    });
    await drain(t);

    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("pending_payment");
    expect((await t.run((ctx) => ctx.db.get(proposalId)))!.status).toBe("payment_pending");

    // Creation wires the expiry job to this exact order.
    const jobs = await scheduledJobs(t);
    const expiryJobs = jobs.filter((job: any) =>
      String(job.name).includes("expirePendingPaymentOrder")
    );
    expect(expiryJobs).toHaveLength(1);
    expect(expiryJobs[0].args[0].orderId).toBe(orderId);

    const result = await t.mutation(internal.projects.expirePendingPaymentOrder, {
      orderId,
    });
    expect(result).toBe("expired");

    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("cancelled");
    // The proposal is no longer held, so the client can hire again.
    expect((await t.run((ctx) => ctx.db.get(proposalId)))!.status).toBe("pending");
    // The project itself is still open for new proposals/orders.
    expect((await t.run((ctx) => ctx.db.get(projectId)))!.status).toBe("open");

    const clientNotes = await notesFor(t, clientId);
    const freelancerNotes = await notesFor(t, freelancerId);
    expect(clientNotes.some((row) => row.type === "order_expired")).toBe(true);
    expect(freelancerNotes.some((row) => row.type === "order_expired")).toBe(true);

    const logs = await t.run((ctx) => ctx.db.query("activityLogs").collect());
    expect(logs.some((row) => row.action === "Order Expired")).toBe(true);

    // A second run is a no-op: the order is already cancelled.
    await expect(
      t.mutation(internal.projects.expirePendingPaymentOrder, { orderId })
    ).resolves.toBe("skipped");

    // The abandoned checkout no longer blocks a fresh order for the project.
    const retryOrderId = await asUser(t, clientId).mutation(api.proposals.acceptProposal, {
      proposalId,
    });
    expect(retryOrderId).not.toBe(orderId);
    expect((await t.run((ctx) => ctx.db.get(retryOrderId)))!.status).toBe("pending_payment");

    await drain(t);
  });

  it("leaves a paid or already-progressed order untouched", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedClient(t, "paid-client@college.edu");
    const freelancerId = await seedFreelancer(t, "paid-freelancer@college.edu");

    const makeOrder = (extra: Record<string, unknown> = {}) =>
      t.run((ctx) =>
        ctx.db.insert("orders", {
          clientId,
          freelancerId,
          title: "Landing page build",
          description: "Build a marketing landing page",
          price: 1000,
          deliveryTime: 3,
          status: "pending_payment",
          ...extra,
        })
      );

    // Checkout reached Razorpay and the payment was captured.
    const paidOrderId = await makeOrder();
    await t.run((ctx) =>
      ctx.db.insert("payments", {
        orderId: paidOrderId,
        razorpayOrderId: "order_paid_1",
        razorpayPaymentId: "pay_paid_1",
        amount: 1000,
        status: "funded",
      })
    );

    // A pending payment row with a captured id also counts as money attached.
    const capturedButPendingRowId = await makeOrder();
    await t.run((ctx) =>
      ctx.db.insert("payments", {
        orderId: capturedButPendingRowId,
        razorpayOrderId: "order_paid_2",
        razorpayPaymentId: "pay_paid_2",
        amount: 1000,
        status: "pending",
      })
    );

    const activeOrderId = await makeOrder({ status: "active" });
    const completedOrderId = await makeOrder({ status: "completed" });
    const disputedOrderId = await makeOrder({ status: "disputed" });
    const deletedOrderId = await makeOrder({ deletedAt: Date.now() });

    for (const orderId of [
      paidOrderId,
      capturedButPendingRowId,
      activeOrderId,
      completedOrderId,
      disputedOrderId,
      deletedOrderId,
    ]) {
      await expect(
        t.mutation(internal.projects.expirePendingPaymentOrder, { orderId })
      ).resolves.toBe("skipped");
    }

    expect((await t.run((ctx) => ctx.db.get(paidOrderId)))!.status).toBe("pending_payment");
    expect((await t.run((ctx) => ctx.db.get(activeOrderId)))!.status).toBe("active");
    expect((await t.run((ctx) => ctx.db.get(completedOrderId)))!.status).toBe("completed");
    expect((await t.run((ctx) => ctx.db.get(disputedOrderId)))!.status).toBe("disputed");
    expect((await t.run((ctx) => ctx.db.get(deletedOrderId)))!.status).toBe("pending_payment");

    // No spurious expiry notices were queued for any of them.
    const clientNotes = await notesFor(t, clientId);
    expect(clientNotes.some((row) => row.type === "order_expired")).toBe(false);
  });

  it("expires an abandoned direct hire the same way", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedClient(t, "direct-client@college.edu");
    const freelancerId = await seedFreelancer(t, "direct-freelancer@college.edu");
    const gigId = await t.run((ctx) =>
      ctx.db.insert("gigs", {
        freelancerId,
        title: "Landing page",
        description: "A landing page build",
        category: "dev",
        tags: [],
        basePrice: 1000,
        deliveryTime: 3,
        images: [],
        isActive: true,
        totalOrders: 0,
      })
    );

    const orderId = await asUser(t, clientId).mutation(api.projects.createDirectOrder, {
      freelancerId,
      gigId,
      title: "Landing page for my startup",
      description: "Please build the page described in the gig.",
      price: 1000,
      deliveryTime: 3,
    });
    await drain(t);

    const jobs = await scheduledJobs(t);
    expect(
      jobs.some(
        (job: any) =>
          String(job.name).includes("expirePendingPaymentOrder") &&
          job.args[0].orderId === orderId
      )
    ).toBe(true);

    await expect(
      t.mutation(internal.projects.expirePendingPaymentOrder, { orderId })
    ).resolves.toBe("expired");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("cancelled");
  });
});
