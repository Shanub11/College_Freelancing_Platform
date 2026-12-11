import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * The full escalation path a user actually takes: an order party opens a
 * dispute through the mutation the order card calls, the ticket appears in the
 * admin queue, and the admin resolves it with money movement.
 */

const razorpay = vi.hoisted(() => ({
  refund: vi.fn(),
  transfer: vi.fn(),
}));

vi.mock("razorpay", () => ({
  default: class MockRazorpay {
    payments = { refund: razorpay.refund, transfer: razorpay.transfer };
  },
}));

const modules = import.meta.glob("../convex/**/*.ts");
const originalBrevoKey = process.env.BREVO_API_KEY;
const originalKeyId = process.env.RAZORPAY_KEY_ID;
const originalKeySecret = process.env.RAZORPAY_KEY_SECRET;

beforeEach(() => {
  delete process.env.BREVO_API_KEY;
  process.env.RAZORPAY_KEY_ID = "rzp_test_key";
  process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret";
  razorpay.refund.mockReset().mockResolvedValue({ id: "rfnd_flow_1" });
  razorpay.transfer
    .mockReset()
    .mockResolvedValue({ items: [{ id: "trf_flow_1" }] });
});

afterEach(() => {
  if (originalBrevoKey !== undefined) process.env.BREVO_API_KEY = originalBrevoKey;
  if (originalKeyId !== undefined) process.env.RAZORPAY_KEY_ID = originalKeyId;
  if (originalKeySecret !== undefined) {
    process.env.RAZORPAY_KEY_SECRET = originalKeySecret;
  }
  vi.restoreAllMocks();
});

type Harness = ReturnType<typeof convexTest>;

async function drain(t: Harness) {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 30));
    await t.finishInProgressScheduledFunctions();
  }
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|flow-session` });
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

async function seedFundedOrder(t: Harness) {
  const clientId = await seedUser(t, "flow-client@college.edu");
  const freelancerId = await seedUser(t, "flow-freelancer@college.edu");
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId: freelancerId,
      userType: "freelancer",
      firstName: "Free",
      lastName: "Lancer",
      isVerified: true,
      totalReviews: 0,
      isPayoutReady: true,
      razorpayAccountId: "acc_flow",
      payoutOnboardingStatus: "activated",
    })
  );
  const orderId = await t.run((ctx) =>
    ctx.db.insert("orders", {
      clientId,
      freelancerId,
      title: "Landing page build",
      description: "Build a marketing landing page",
      price: 1000,
      platformFee: 100,
      freelancerPayout: 900,
      deliveryTime: 3,
      status: "active",
      deadline: Date.now() + 3 * 24 * 60 * 60 * 1000,
    })
  );
  const paymentId = await t.run((ctx) =>
    ctx.db.insert("payments", {
      orderId,
      razorpayOrderId: "order_flow_1",
      razorpayPaymentId: "pay_flow_1",
      amount: 1000,
      status: "funded",
      statusUpdatedAt: Date.now(),
    })
  );
  return { clientId, freelancerId, orderId, paymentId };
}

describe("dispute escalation from the order card to the admin queue", () => {
  it("opens a dispute, shows it to the admin and refunds on resolution", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "flow-admin@college.edu");
    const { clientId, freelancerId, orderId, paymentId } =
      await seedFundedOrder(t);

    // Exactly what OrderActionButtons submits.
    const disputeId = await asUser(t, clientId).mutation(api.disputes.openDispute, {
      orderId,
      reason: "The delivered page is missing the checkout section we agreed on.",
      amount: 400,
    });
    await drain(t);

    const queue = await asUser(t, adminId).query(api.disputes.getOpenTickets, {});
    const ticket = queue.disputes.find((row) => row._id === disputeId)!;
    expect(ticket).toBeTruthy();
    expect(ticket.order!._id).toBe(orderId);
    expect(ticket.creatorId).toBe(clientId);
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("disputed");

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_refund",
      notes: "Delivery incomplete; refunding the client.",
    });
    await drain(t);

    expect(razorpay.refund).toHaveBeenCalledTimes(1);
    expect(razorpay.refund).toHaveBeenCalledWith("pay_flow_1", {
      amount: 100_000,
    });
    expect(razorpay.transfer).not.toHaveBeenCalled();

    const payment = (await t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(payment.status).toBe("refunded");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("cancelled");

    const clientNotes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", clientId))
        .collect()
    );
    expect(clientNotes.some((row) => row.type === "dispute_resolved")).toBe(true);
    expect(clientNotes.some((row) => row.type === "refund_processed")).toBe(true);

    const freelancerNotes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", freelancerId))
        .collect()
    );
    expect(freelancerNotes.some((row) => row.type === "dispute_resolved")).toBe(true);
  });

  it("lets the admin release the escrow from the same queue", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "flow-release-admin@college.edu");
    const { freelancerId, orderId, paymentId } = await seedFundedOrder(t);

    // The freelancer can escalate an unresponsive client.
    const disputeId = await asUser(t, freelancerId).mutation(api.disputes.openDispute, {
      orderId,
      reason: "The client stopped responding after the delivery was submitted.",
      amount: 1000,
    });
    await drain(t);

    const queue = await asUser(t, adminId).query(api.disputes.getOpenTickets, {});
    expect(queue.disputes.map((row) => row._id)).toContain(disputeId);

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_release",
      notes: "Delivery matches the brief; releasing the escrow.",
    });
    await drain(t);

    expect(razorpay.transfer).toHaveBeenCalledTimes(1);
    expect(razorpay.transfer).toHaveBeenCalledWith("pay_flow_1", {
      transfers: [
        { account: "acc_flow", amount: 90_000, currency: "INR" },
      ],
    });
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("released");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("completed");
  });
});
