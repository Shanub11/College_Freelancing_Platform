import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";

/**
 * Provider refunds seen through webhooks must never rewrite a payment whose
 * money already moved. Partial refunds accumulate, duplicate refund ids count
 * once, and reaching the full amount closes the payment like a full refund.
 */

const modules = import.meta.glob("../convex/**/*.ts");
const originalBrevoKey = process.env.BREVO_API_KEY;

beforeEach(() => {
  delete process.env.BREVO_API_KEY;
});

afterEach(() => {
  if (originalBrevoKey !== undefined) process.env.BREVO_API_KEY = originalBrevoKey;
  vi.restoreAllMocks();
});

type Harness = ReturnType<typeof convexTest>;

async function seedPayment(
  t: Harness,
  opts: {
    status:
      | "funded"
      | "released"
      | "partially_settled"
      | "partially_refunded";
    refundedAmount?: number;
    releasedAmount?: number;
    razorpayRefundId?: string;
    providerRefundIds?: string[];
  }
) {
  const clientId = await t.run((ctx) =>
    ctx.db.insert("users", { email: `ledger-client-${Math.random()}@college.edu` })
  );
  const freelancerId = await t.run((ctx) =>
    ctx.db.insert("users", { email: `ledger-free-${Math.random()}@college.edu` })
  );
  const projectId = await t.run((ctx) =>
    ctx.db.insert("projectRequests", {
      clientId,
      title: "Landing page build",
      description: "A long enough project description for the refund tests",
      category: "dev",
      deadline: Date.now() + 7 * 24 * 60 * 60 * 1000,
      skills: [],
      status: "in_progress",
      proposalCount: 1,
      selectedFreelancer: freelancerId,
    })
  );
  const orderStatus =
    opts.status === "released" || opts.status === "partially_settled"
      ? "completed"
      : "active";
  const orderId = await t.run((ctx) =>
    ctx.db.insert("orders", {
      clientId,
      freelancerId,
      projectId,
      title: "Landing page build",
      description: "Build a marketing landing page",
      price: 1000,
      platformFee: 100,
      freelancerPayout: 900,
      deliveryTime: 3,
      status: orderStatus,
    })
  );
  const razorpayPaymentId = `pay_ledger_${Math.random()}`;
  const paymentId = await t.run((ctx) =>
    ctx.db.insert("payments", {
      orderId,
      razorpayOrderId: `order_ledger_${Math.random()}`,
      razorpayPaymentId,
      amount: 1000,
      status: opts.status,
      statusUpdatedAt: Date.now(),
      refundedAmount: opts.refundedAmount,
      releasedAmount: opts.releasedAmount,
      razorpayRefundId: opts.razorpayRefundId,
      providerRefundIds: opts.providerRefundIds,
    })
  );
  if (opts.status === "partially_settled") {
    await t.run((ctx) => ctx.db.patch(projectId, { status: "completed" }));
  }
  return { clientId, freelancerId, projectId, orderId, paymentId, razorpayPaymentId };
}

describe("provider refund ledger", () => {
  it("leaves a partially settled payment unchanged for its own refund or a new one", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedPayment(t, {
      status: "partially_settled",
      refundedAmount: 300,
      releasedAmount: 630,
      razorpayRefundId: "rfnd_own",
    });

    const own = await t.mutation(internal.payments.applyProviderRefund, {
      razorpayPaymentId: seed.razorpayPaymentId,
      refundId: "rfnd_own",
      refundedAmount: 300,
    });
    expect(own).toBe("already");

    const fresh = await t.mutation(internal.payments.applyProviderRefund, {
      razorpayPaymentId: seed.razorpayPaymentId,
      refundId: "rfnd_new",
      refundedAmount: 100,
    });
    expect(fresh).toBe("conflict");

    const payment = (await t.run((ctx) => ctx.db.get(seed.paymentId)))!;
    expect(payment.status).toBe("partially_settled");
    expect(payment.refundedAmount).toBe(300);
    expect(payment.releasedAmount).toBe(630);
    expect(payment.razorpayRefundId).toBe("rfnd_own");
    expect(payment.providerRefundIds).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(seed.orderId)))!.status).toBe("completed");
    expect((await t.run((ctx) => ctx.db.get(seed.projectId)))!.status).toBe(
      "completed"
    );
  });

  it("returns conflict and changes nothing for a partial refund on a released payment", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedPayment(t, { status: "released" });

    const outcome = await t.mutation(internal.payments.applyProviderRefund, {
      razorpayPaymentId: seed.razorpayPaymentId,
      refundId: "rfnd_late",
      refundedAmount: 250,
    });
    expect(outcome).toBe("conflict");

    const payment = (await t.run((ctx) => ctx.db.get(seed.paymentId)))!;
    expect(payment.status).toBe("released");
    expect(payment.refundedAmount).toBeUndefined();
    expect(payment.providerRefundIds).toBeUndefined();
    expect((await t.run((ctx) => ctx.db.get(seed.orderId)))!.status).toBe("completed");
    expect((await t.run((ctx) => ctx.db.get(seed.projectId)))!.status).toBe(
      "in_progress"
    );
  });

  it("adds separate partial refunds and ends refunded when they reach the payment amount", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedPayment(t, { status: "funded" });

    const first = await t.mutation(internal.payments.applyProviderRefund, {
      razorpayPaymentId: seed.razorpayPaymentId,
      refundId: "rfnd_part_a",
      refundedAmount: 400,
    });
    expect(first).toBe("partial");
    let payment = (await t.run((ctx) => ctx.db.get(seed.paymentId)))!;
    expect(payment.status).toBe("partially_refunded");
    expect(payment.refundedAmount).toBe(400);
    expect(payment.providerRefundIds).toEqual(["rfnd_part_a"]);
    expect((await t.run((ctx) => ctx.db.get(seed.orderId)))!.status).toBe("active");
    expect((await t.run((ctx) => ctx.db.get(seed.projectId)))!.status).toBe(
      "in_progress"
    );

    const second = await t.mutation(internal.payments.applyProviderRefund, {
      razorpayPaymentId: seed.razorpayPaymentId,
      refundId: "rfnd_part_b",
      refundedAmount: 600,
    });
    expect(second).toBe("full");

    payment = (await t.run((ctx) => ctx.db.get(seed.paymentId)))!;
    expect(payment.status).toBe("refunded");
    expect(payment.refundedAmount).toBe(1000);
    expect(payment.providerRefundIds).toEqual(["rfnd_part_a", "rfnd_part_b"]);
    expect(payment.razorpayRefundId).toBe("rfnd_part_b");
    expect((await t.run((ctx) => ctx.db.get(seed.orderId)))!.status).toBe("cancelled");
    expect((await t.run((ctx) => ctx.db.get(seed.projectId)))!.status).toBe(
      "cancelled"
    );

    const notes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", seed.clientId))
        .collect()
    );
    expect(notes.filter((row) => row.type === "refund_processed")).toHaveLength(2);
  });

  it("counts the same refund sent as refund.created and refund.processed once", async () => {
    const t = convexTest(schema, modules);
    const seed = await seedPayment(t, { status: "funded" });

    const created = await t.mutation(internal.payments.applyProviderRefund, {
      razorpayPaymentId: seed.razorpayPaymentId,
      refundId: "rfnd_same",
      refundedAmount: 400,
    });
    expect(created).toBe("partial");

    const processed = await t.mutation(internal.payments.applyProviderRefund, {
      razorpayPaymentId: seed.razorpayPaymentId,
      refundId: "rfnd_same",
      refundedAmount: 400,
    });
    expect(processed).toBe("already");

    const payment = (await t.run((ctx) => ctx.db.get(seed.paymentId)))!;
    expect(payment.status).toBe("partially_refunded");
    expect(payment.refundedAmount).toBe(400);
    expect(payment.providerRefundIds).toEqual(["rfnd_same"]);
    const notes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", seed.clientId))
        .collect()
    );
    expect(notes.filter((row) => row.type === "refund_processed")).toHaveLength(1);
  });
});
