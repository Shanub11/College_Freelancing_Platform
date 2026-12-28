import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";
import { computeFreelancerPayout } from "../convex/lib/fees";

/**
 * Partial dispute settlement: the disputed portion is refunded to the client and
 * the freelancer's share of the rest is released, using the same Razorpay
 * refund/transfer calls and the same single-claim guards as the full paths.
 * Zero -> full release, >= order total -> full refund, and a payment that is not
 * funded must not move any money or close the ticket.
 */

const razorpay = vi.hoisted(() => ({
  refund: vi.fn(),
  transfer: vi.fn(),
}));

vi.mock("razorpay", () => ({
  default: class MockRazorpay {
    // Route transfers are created from the payment, not via /transfers.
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
  razorpay.refund.mockReset().mockResolvedValue({ id: "rfnd_partial_1" });
  razorpay.transfer
    .mockReset()
    .mockResolvedValue({ items: [{ id: "trf_partial_1" }] });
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

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|partial-session` });
}

type Scenario = {
  orderPrice?: number;
  freelancerPayout?: number;
  disputeAmount?: number;
  paymentStatus?: "funded" | "pending" | "released" | "refunded" | "releasing";
  withPayment?: boolean;
};

async function seedDisputedOrder(t: Harness, opts: Scenario = {}) {
  const price = opts.orderPrice ?? 1000;
  const payout = opts.freelancerPayout ?? computeFreelancerPayout(price);
  const clientId = await seedUser(t, `partial-client-${Math.random()}@college.edu`);
  const freelancerId = await seedUser(
    t,
    `partial-freelancer-${Math.random()}@college.edu`
  );
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId: freelancerId,
      userType: "freelancer",
      firstName: "Free",
      lastName: "Lancer",
      isVerified: true,
      totalReviews: 0,
      isPayoutReady: true,
      razorpayAccountId: "acc_partial_test",
      payoutOnboardingStatus: "activated",
    })
  );

  const orderId = await t.run((ctx) =>
    ctx.db.insert("orders", {
      clientId,
      freelancerId,
      title: "Landing page build",
      description: "Build a marketing landing page",
      price,
      platformFee: price - payout,
      freelancerPayout: payout,
      deliveryTime: 3,
      status: "disputed",
    })
  );

  let paymentId: any = null;
  if (opts.withPayment !== false) {
    paymentId = await t.run((ctx) =>
      ctx.db.insert("payments", {
        orderId,
        razorpayOrderId: `order_partial_${price}`,
        razorpayPaymentId: `pay_partial_${price}`,
        amount: price,
        status: opts.paymentStatus ?? "funded",
      })
    );
  }

  const disputeId = await t.run((ctx) =>
    ctx.db.insert("disputes", {
      orderId,
      creatorId: clientId,
      reason: "Part of the delivery was missing from the agreed scope.",
      description: "Part of the delivery was missing from the agreed scope.",
      amount: opts.disputeAmount ?? 300,
      status: "open",
    })
  );

  return { clientId, freelancerId, orderId, paymentId, disputeId };
}

describe("partial dispute settlement", () => {
  it("refunds the amount the admin enters, releases the rest and records both amounts", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "partial-admin@college.edu");
    const { clientId, freelancerId, orderId, paymentId, disputeId } =
      await seedDisputedOrder(t, { orderPrice: 1000, disputeAmount: 900 });

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_partial",
      refundAmount: 300,
      notes: "₹300 refunded for the missing section; the rest stands.",
    });
    await drain(t);

    const dispute = (await t.run((ctx) => ctx.db.get(disputeId)))!;
    expect(dispute.status).toBe("resolved_partial");

    // One refund for exactly the disputed part, one transfer for the freelancer's
    // share of the remainder (90% of ₹700).
    expect(razorpay.refund).toHaveBeenCalledTimes(1);
    expect(razorpay.refund).toHaveBeenCalledWith("pay_partial_1000", {
      amount: 30_000,
      // The freelancer's transfer must not be clawed back.
      reverse_all: 0,
    });
    expect(razorpay.transfer).toHaveBeenCalledTimes(1);
    expect(razorpay.transfer).toHaveBeenCalledWith("pay_partial_1000", {
      transfers: [
        {
          account: "acc_partial_test",
          amount: 63_000,
          currency: "INR",
        },
      ],
    });

    const payment = (await t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(payment.status).toBe("partially_settled");
    expect(payment.refundedAmount).toBe(300);
    expect(payment.releasedAmount).toBe(computeFreelancerPayout(700));
    expect(payment.razorpayRefundId).toBe("rfnd_partial_1");
    expect(payment.razorpayTransferId).toBe("trf_partial_1");

    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("completed");

    // Each side learns its own amount.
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
    expect(
      clientNotes.some(
        (row) => row.type === "refund_processed" && row.message.includes("₹300")
      )
    ).toBe(true);
    expect(
      freelancerNotes.some(
        (row) =>
          row.type === "funds_released" && row.message.includes("₹630")
      )
    ).toBe(true);
    expect(clientNotes.some((row) => row.type === "dispute_resolved")).toBe(true);
    expect(freelancerNotes.some((row) => row.type === "dispute_resolved")).toBe(true);

    const logs = await t.run((ctx) => ctx.db.query("activityLogs").collect());
    const resolvedLog = logs.find((row) => row.action === "Dispute Resolved")!;
    expect(resolvedLog.details).toMatch(/resolved_partial/);
    expect(resolvedLog.details).toMatch(/₹300/);

    // No second refund: the dispute is closed…
    await expect(
      asUser(t, adminId).mutation(api.disputes.resolveDispute, {
        disputeId,
        resolution: "resolved_partial",
        notes: "Retrying the same settlement.",
      })
    ).rejects.toThrow(/already resolved/i);

    // …and re-running the action itself is a no-op.
    await expect(
      t.action(internal.paymentActions.settleDisputePartially, {
        orderId,
        refundAmount: 300,
      })
    ).resolves.toBeNull();
    expect(razorpay.refund).toHaveBeenCalledTimes(1);
    expect(razorpay.transfer).toHaveBeenCalledTimes(1);
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe(
      "partially_settled"
    );
  });

  it("rejects a zero or negative refund amount without moving money", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "zero-admin@college.edu");
    const { orderId, paymentId, disputeId } = await seedDisputedOrder(t, {
      orderPrice: 1000,
      disputeAmount: 300,
    });

    for (const refundAmount of [0, -50]) {
      await expect(
        asUser(t, adminId).mutation(api.disputes.resolveDispute, {
          disputeId,
          resolution: "resolved_partial",
          refundAmount,
          notes: "Not a valid partial refund.",
        })
      ).rejects.toThrow(/greater than zero/i);
    }

    await drain(t);
    expect(razorpay.refund).not.toHaveBeenCalled();
    expect(razorpay.transfer).not.toHaveBeenCalled();
    expect((await t.run((ctx) => ctx.db.get(disputeId)))!.status).toBe("open");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("disputed");
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("funded");
  });

  it("rejects a missing refund amount and one that is not below the order price", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "full-admin@college.edu");
    const { orderId, paymentId, disputeId } = await seedDisputedOrder(t, {
      orderPrice: 1000,
      disputeAmount: 300,
    });

    await expect(
      asUser(t, adminId).mutation(api.disputes.resolveDispute, {
        disputeId,
        resolution: "resolved_partial",
        notes: "No amount entered by the admin.",
      })
    ).rejects.toThrow(/refund amount/i);

    for (const refundAmount of [1000, 1500]) {
      await expect(
        asUser(t, adminId).mutation(api.disputes.resolveDispute, {
          disputeId,
          resolution: "resolved_partial",
          refundAmount,
          notes: "The whole order or more is not a partial refund.",
        })
      ).rejects.toThrow(/less than the order price/i);
    }

    await drain(t);
    expect(razorpay.refund).not.toHaveBeenCalled();
    expect(razorpay.transfer).not.toHaveBeenCalled();
    expect((await t.run((ctx) => ctx.db.get(disputeId)))!.status).toBe("open");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("disputed");
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("funded");
  });

  it("uses the admin's refund amount and ignores the amount typed on the ticket", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "over-admin@college.edu");
    const { paymentId, disputeId } = await seedDisputedOrder(t, {
      orderPrice: 1000,
      disputeAmount: 5000,
    });

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_partial",
      refundAmount: 300,
      notes: "The ticket amount was wrong; the admin entered ₹300.",
    });
    await drain(t);

    expect(razorpay.refund).toHaveBeenCalledTimes(1);
    expect(razorpay.refund).toHaveBeenCalledWith("pay_partial_1000", {
      amount: 30_000,
      reverse_all: 0,
    });
    expect(razorpay.transfer).toHaveBeenCalledTimes(1);
    const payment = (await t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(payment.status).toBe("partially_settled");
    expect(payment.refundedAmount).toBe(300);
  });

  it("refuses to settle when the payment is not funded, changing nothing", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "unfunded-admin@college.edu");
    const { orderId, paymentId, disputeId } = await seedDisputedOrder(t, {
      paymentStatus: "pending",
      disputeAmount: 300,
    });

    await expect(
      asUser(t, adminId).mutation(api.disputes.resolveDispute, {
        disputeId,
        resolution: "resolved_partial",
        refundAmount: 300,
        notes: "Try to split an unpaid order.",
      })
    ).rejects.toThrow(/not in a refundable state/i);

    expect(razorpay.refund).not.toHaveBeenCalled();
    expect(razorpay.transfer).not.toHaveBeenCalled();
    expect((await t.run((ctx) => ctx.db.get(disputeId)))!.status).toBe("open");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("disputed");
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("pending");
  });

  it("rejects a missing payment and non-admin callers without moving money", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "nopay-admin@college.edu");
    const noPayment = await seedDisputedOrder(t, {
      disputeAmount: 300,
      withPayment: false,
    });

    await expect(
      asUser(t, adminId).mutation(api.disputes.resolveDispute, {
        disputeId: noPayment.disputeId,
        resolution: "resolved_partial",
        refundAmount: 300,
        notes: "There is no payment for this order.",
      })
    ).rejects.toThrow(/not in a refundable state/i);

    const withPayment = await seedDisputedOrder(t, { disputeAmount: 300 });
    await expect(
      asUser(t, withPayment.clientId).mutation(api.disputes.resolveDispute, {
        disputeId: withPayment.disputeId,
        resolution: "resolved_partial",
        refundAmount: 300,
        notes: "A client trying to settle their own dispute.",
      })
    ).rejects.toThrow(/admin/i);

    expect(razorpay.refund).not.toHaveBeenCalled();
    expect(razorpay.transfer).not.toHaveBeenCalled();
    expect((await t.run((ctx) => ctx.db.get(withPayment.disputeId)))!.status).toBe(
      "open"
    );
    expect((await t.run((ctx) => ctx.db.get(withPayment.paymentId)))!.status).toBe(
      "funded"
    );
  });
});
