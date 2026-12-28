import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";

/**
 * Scheduled reconciliation checks old pending payments with Razorpay and
 * applies captures the webhook missed by calling the same `markAsFunded`
 * checks as the webhook. The job must be safe to run twice and must not start
 * a refund or a transfer of its own.
 */

const modules = import.meta.glob("../convex/**/*.ts");

const originalBrevoKey = process.env.BREVO_API_KEY;
const originalKeyId = process.env.RAZORPAY_KEY_ID;
const originalKeySecret = process.env.RAZORPAY_KEY_SECRET;

beforeEach(() => {
  delete process.env.BREVO_API_KEY;
  process.env.RAZORPAY_KEY_ID = "rzp_test_key";
  process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret";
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

async function seedPendingPayment(
  t: Harness,
  opts: { razorpayOrderId?: string; old?: boolean } = {}
) {
  const clientId = await t.run((ctx) =>
    ctx.db.insert("users", { email: `cron-client-${Math.random()}@college.edu` })
  );
  const freelancerId = await t.run((ctx) =>
    ctx.db.insert("users", { email: `cron-free-${Math.random()}@college.edu` })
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
      razorpayAccountId: "acc_cron_test",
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
      status: "pending_payment",
    })
  );
  const razorpayOrderId = opts.razorpayOrderId ?? `order_cron_${Math.random()}`;
  const paymentId = await t.run((ctx) =>
    ctx.db.insert("payments", {
      orderId,
      razorpayOrderId,
      amount: 1000,
      status: "pending",
      statusUpdatedAt:
        opts.old === false ? Date.now() : Date.now() - 60 * 60 * 1000,
    })
  );
  return { clientId, freelancerId, orderId, paymentId, razorpayOrderId };
}

function stubRazorpayOrderPayments(handler: (url: string) => any[]) {
  const fetchMock = vi.fn(async (url: string | URL) => {
    const items = handler(String(url));
    return new Response(
      JSON.stringify({ entity: "collection", count: items.length, items }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("scheduled pending-payment reconciliation", () => {
  it("records a captured payment the webhook missed, and a second run is a no-op", async () => {
    const t = convexTest(schema, modules);
    const { clientId, freelancerId, orderId, paymentId, razorpayOrderId } =
      await seedPendingPayment(t);
    const fetchMock = stubRazorpayOrderPayments((url) =>
      url.includes(`/orders/${razorpayOrderId}/payments`)
        ? [
            {
              id: "pay_cron_captured",
              order_id: razorpayOrderId,
              status: "captured",
              amount: 100_000,
              currency: "INR",
            },
          ]
        : []
    );

    await t.action(internal.paymentActions.reconcilePendingPayments, {});
    await drain(t);

    const payment = (await t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(payment.status).toBe("funded");
    expect(payment.razorpayPaymentId).toBe("pay_cron_captured");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("active");

    const notes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", freelancerId))
        .collect()
    );
    expect(notes.filter((row) => row.type === "payment_received")).toHaveLength(1);

    // The job never starts a refund or a payout itself.
    expect(
      fetchMock.mock.calls.every(([url]) => !String(url).includes("/refunds"))
    ).toBe(true);
    expect(
      fetchMock.mock.calls.every(([url]) => !String(url).includes("/transfers"))
    ).toBe(true);

    const callsAfterFirstRun = fetchMock.mock.calls.length;
    await t.action(internal.paymentActions.reconcilePendingPayments, {});
    await drain(t);

    // Second run: no old pending row remains, so nothing is processed again.
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirstRun);
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("funded");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("active");
    const notesAfter = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", clientId))
        .collect()
    );
    expect(notesAfter.some((row) => row.type === "payment_received")).toBe(false);
    const freelancerNotesAfter = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", freelancerId))
        .collect()
    );
    expect(
      freelancerNotesAfter.filter((row) => row.type === "payment_received")
    ).toHaveLength(1);
    expect(await t.run((ctx) => ctx.db.query("payments").collect())).toHaveLength(1);
  });

  it("does not treat an uncaptured or mismatched amount payment as funded", async () => {
    const t = convexTest(schema, modules);
    const { orderId, paymentId, razorpayOrderId } = await seedPendingPayment(t);
    stubRazorpayOrderPayments((url) =>
      url.includes(`/orders/${razorpayOrderId}/payments`)
        ? [
            {
              id: "pay_cron_wrong_amount",
              order_id: razorpayOrderId,
              status: "captured",
              amount: 50_000,
              currency: "INR",
            },
          ]
        : []
    );

    await t.action(internal.paymentActions.reconcilePendingPayments, {});
    await drain(t);

    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("pending");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe(
      "pending_payment"
    );
  });

  it("ignores fresh pending payments that may still be in checkout", async () => {
    const t = convexTest(schema, modules);
    const { paymentId, razorpayOrderId } = await seedPendingPayment(t, {
      old: false,
    });
    const fetchMock = stubRazorpayOrderPayments((url) =>
      url.includes(`/orders/${razorpayOrderId}/payments`)
        ? [
            {
              id: "pay_cron_fresh",
              order_id: razorpayOrderId,
              status: "captured",
              amount: 100_000,
              currency: "INR",
            },
          ]
        : []
    );

    await t.action(internal.paymentActions.reconcilePendingPayments, {});
    await drain(t);

    expect(fetchMock).not.toHaveBeenCalled();
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("pending");
  });
});
