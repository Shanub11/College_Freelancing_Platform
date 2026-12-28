import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * Stuck-settlement recovery: an admin can list payments claimed for a payout or
 * refund that never completed, and reconcile them against Razorpay's actual
 * state. Existing transfers/refunds are recorded; only genuinely missing legs
 * are retried.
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
  razorpay.refund.mockReset().mockResolvedValue({ id: "rfnd_stuck_1" });
  razorpay.transfer
    .mockReset()
    .mockResolvedValue({ items: [{ id: "trf_stuck_1" }] });
});

afterEach(() => {
  vi.unstubAllGlobals();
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
  return t.withIdentity({ subject: `${userId}|stuck-session` });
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

type Scenario = {
  status: "releasing" | "refunding" | "funded" | "partially_refunded";
  intent?: "release" | "refund" | "partial" | "unapplied_capture";
  statusUpdatedAt?: number;
  orderStatus?:
    | "pending_payment"
    | "active"
    | "submitted"
    | "disputed"
    | "completed"
    | "cancelled";
  refundedAmount?: number;
};

let counter = 0;

async function seedPayment(t: Harness, scenario: Scenario) {
  const clientId = await seedUser(t, `stuck-client-${counter}@college.edu`);
  const freelancerId = await seedUser(t, `stuck-free-${counter}@college.edu`);
  counter += 1;
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId: freelancerId,
      userType: "freelancer",
      firstName: "Free",
      lastName: "Lancer",
      isVerified: true,
      totalReviews: 0,
      isPayoutReady: true,
      razorpayAccountId: "acc_stuck",
      payoutOnboardingStatus: "activated",
    })
  );
  const razorpayPaymentId = `pay_stuck_${counter}`;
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
      status: scenario.orderStatus ?? "active",
    })
  );
  const paymentId = await t.run((ctx) =>
    ctx.db.insert("payments", {
      orderId,
      razorpayOrderId: `order_stuck_${counter}`,
      razorpayPaymentId,
      amount: 1000,
      status: scenario.status,
      statusUpdatedAt: scenario.statusUpdatedAt ?? Date.now() - 60 * 60 * 1000,
      settlementIntent:
        scenario.intent ??
        (scenario.status === "releasing"
          ? "release"
          : scenario.status === "refunding"
            ? "refund"
            : undefined),
      pendingRefundedAmount: scenario.intent === "partial" ? 300 : undefined,
      pendingReleasedAmount: scenario.intent === "partial" ? 630 : undefined,
      refundedAmount: scenario.refundedAmount,
    })
  );
  return { clientId, freelancerId, orderId, paymentId, razorpayPaymentId };
}

/** Replace the provider HTTP calls the reconciliation action makes. */
function stubProvider(handlers: {
  transfers?: () => any[];
  refunds?: () => any[];
}) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL) => {
      const value = String(url);
      const items = value.includes("/transfers")
        ? (handlers.transfers?.() ?? [])
        : value.includes("/refunds")
          ? (handlers.refunds?.() ?? [])
          : [];
      return new Response(JSON.stringify({ entity: "collection", count: items.length, items }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    })
  );
}

describe("admin stuck-payment recovery", () => {
  it("lists only stale in-flight payments and is admin-only", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "stuck-admin@college.edu");
    const old = Date.now() - 60 * 60 * 1000;
    const staleRelease = await seedPayment(t, {
      status: "releasing",
      statusUpdatedAt: old,
    });
    const staleRefund = await seedPayment(t, {
      status: "refunding",
      statusUpdatedAt: old,
    });
    const fresh = await seedPayment(t, {
      status: "releasing",
      statusUpdatedAt: Date.now(),
    });

    const rows = await asUser(t, adminId).query(api.payments.getStuckPayments, {});
    const ids = rows.map((row: any) => row._id);
    expect(ids).toContain(staleRelease.paymentId);
    expect(ids).toContain(staleRefund.paymentId);
    expect(ids).not.toContain(fresh.paymentId);
    expect(rows[0].orderTitle).toBe("Landing page build");

    await expect(
      asUser(t, staleRelease.clientId).query(api.payments.getStuckPayments, {})
    ).rejects.toThrow(/admin/i);
  });

  it("also lists final orders with funded escrow and non-final orders left partially refunded", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "stuck-admin-extended@college.edu");
    const completedFunded = await seedPayment(t, {
      status: "funded",
      orderStatus: "completed",
    });
    const cancelledFunded = await seedPayment(t, {
      status: "funded",
      orderStatus: "cancelled",
    });
    const activeFunded = await seedPayment(t, {
      status: "funded",
      orderStatus: "active",
    });
    const activePartial = await seedPayment(t, {
      status: "partially_refunded",
      orderStatus: "active",
      refundedAmount: 400,
    });
    const completedPartial = await seedPayment(t, {
      status: "partially_refunded",
      orderStatus: "completed",
      refundedAmount: 400,
    });

    const rows = await asUser(t, adminId).query(api.payments.getStuckPayments, {});
    const ids = rows.map((row: any) => row._id);
    expect(ids).toContain(completedFunded.paymentId);
    expect(ids).toContain(cancelledFunded.paymentId);
    expect(ids).toContain(activePartial.paymentId);
    expect(ids).not.toContain(activeFunded.paymentId);
    expect(ids).not.toContain(completedPartial.paymentId);

    // This is a read-only list: no money moved and no payment changed status.
    expect(razorpay.refund).not.toHaveBeenCalled();
    expect(razorpay.transfer).not.toHaveBeenCalled();
    expect((await t.run((ctx) => ctx.db.get(activePartial.paymentId)))!.status).toBe(
      "partially_refunded"
    );
    expect((await t.run((ctx) => ctx.db.get(completedFunded.paymentId)))!.status).toBe(
      "funded"
    );
  });

  it("marks a stuck release as released when the provider already has the transfer", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "stuck-admin2@college.edu");
    const { paymentId, freelancerId } = await seedPayment(t, {
      status: "releasing",
      orderStatus: "completed",
    });
    stubProvider({ transfers: () => [{ id: "trf_existing", status: "processed" }] });

    const result = await asUser(t, adminId).action(
      api.paymentActions.adminReconcileStuckPayment,
      { paymentId }
    );

    expect(result.outcome).toBe("released");
    expect(razorpay.transfer).not.toHaveBeenCalled();
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("released");

    const notes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", freelancerId))
        .collect()
    );
    expect(notes.some((row) => row.type === "funds_released")).toBe(true);
    await drain(t);
  });

  it("retries a release when no transfer reached Razorpay", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "stuck-admin3@college.edu");
    const { paymentId, razorpayPaymentId } = await seedPayment(t, {
      status: "releasing",
      orderStatus: "completed",
    });
    stubProvider({ transfers: () => [] });

    const result = await asUser(t, adminId).action(
      api.paymentActions.adminReconcileStuckPayment,
      { paymentId }
    );

    expect(result.outcome).toBe("release_retried");
    expect(razorpay.transfer).toHaveBeenCalledTimes(1);
    expect(razorpay.transfer).toHaveBeenCalledWith(razorpayPaymentId, {
      transfers: [{ account: "acc_stuck", amount: 90_000, currency: "INR" }],
    });
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("released");
    await drain(t);
  });

  it("records an existing refund and retries a missing one", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "stuck-admin4@college.edu");

    const recorded = await seedPayment(t, {
      status: "refunding",
      intent: "refund",
      orderStatus: "cancelled",
    });
    stubProvider({ refunds: () => [{ id: "rfnd_existing", status: "processed", amount: 100_000 }] });

    const first = await asUser(t, adminId).action(
      api.paymentActions.adminReconcileStuckPayment,
      { paymentId: recorded.paymentId }
    );
    expect(first.outcome).toBe("refunded");
    expect(razorpay.refund).not.toHaveBeenCalled();
    expect((await t.run((ctx) => ctx.db.get(recorded.paymentId)))!.status).toBe("refunded");

    const missing = await seedPayment(t, {
      status: "refunding",
      intent: "refund",
      orderStatus: "cancelled",
    });
    stubProvider({ refunds: () => [] });

    const second = await asUser(t, adminId).action(
      api.paymentActions.adminReconcileStuckPayment,
      { paymentId: missing.paymentId }
    );
    expect(second.outcome).toBe("refund_retried");
    expect(razorpay.refund).toHaveBeenCalledTimes(1);
    expect((await t.run((ctx) => ctx.db.get(missing.paymentId)))!.status).toBe("refunded");
    await drain(t);
  });

  it("records a split settlement when both legs already moved, without retrying", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "stuck-admin5@college.edu");
    const { paymentId } = await seedPayment(t, {
      status: "refunding",
      intent: "partial",
      orderStatus: "completed",
    });
    stubProvider({
      transfers: () => [{ id: "trf_existing", status: "processed" }],
      refunds: () => [{ id: "rfnd_existing", status: "processed", amount: 30_000 }],
    });

    const result = await asUser(t, adminId).action(
      api.paymentActions.adminReconcileStuckPayment,
      { paymentId }
    );

    expect(result.outcome).toBe("partially_settled");
    expect(razorpay.refund).not.toHaveBeenCalled();
    expect(razorpay.transfer).not.toHaveBeenCalled();
    const payment = (await t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(payment.status).toBe("partially_settled");
    expect(payment.refundedAmount).toBe(300);
    expect(payment.releasedAmount).toBe(630);
    await drain(t);
  });

  it("can refund a stuck release instead, when no transfer reached Razorpay", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "stuck-admin7@college.edu");
    const { paymentId, razorpayPaymentId } = await seedPayment(t, {
      status: "releasing",
      orderStatus: "completed",
    });
    stubProvider({ transfers: () => [] });

    const result = await asUser(t, adminId).action(
      api.paymentActions.adminReconcileStuckPayment,
      { paymentId, mode: "reverse" }
    );

    expect(result.outcome).toBe("refunded_instead");
    expect(razorpay.refund).toHaveBeenCalledWith(razorpayPaymentId, {
      amount: 100_000,
    });
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("refunded");
    await drain(t);
  });

  it("refuses to reverse a release whose transfer already exists", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "stuck-admin8@college.edu");
    const { paymentId } = await seedPayment(t, { status: "releasing" });
    stubProvider({ transfers: () => [{ id: "trf_existing", status: "processed" }] });

    const result = await asUser(t, adminId).action(
      api.paymentActions.adminReconcileStuckPayment,
      { paymentId, mode: "reverse" }
    );

    expect(result.outcome).toBe("manual_required");
    expect(razorpay.refund).not.toHaveBeenCalled();
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("releasing");
    await drain(t);
  });

  it("does not reconcile a settlement that is still recent", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "stuck-admin6@college.edu");
    const { paymentId } = await seedPayment(t, {
      status: "releasing",
      statusUpdatedAt: Date.now(),
    });

    const result = await asUser(t, adminId).action(
      api.paymentActions.adminReconcileStuckPayment,
      { paymentId }
    );
    expect(result.outcome).toBe("too_recent");
    expect(razorpay.transfer).not.toHaveBeenCalled();
  });
});
