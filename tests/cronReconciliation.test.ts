import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";

/**
 * Scheduled reconciliation checks old pending and failed payments with
 * Razorpay and applies captures the webhook missed by calling the same
 * `markAsFunded` checks as the webhook. Rows are rotated by lastReconciledAt,
 * only rows created in the last 7 days are sent to Razorpay, and no run starts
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
  opts: {
    razorpayOrderId?: string;
    ageMs?: number;
    status?: "pending" | "failed";
  } = {}
) {
  const ageMs = opts.ageMs ?? 60 * 60 * 1000;
  const createdAt = Date.now() - ageMs;
  const nowSpy = vi.spyOn(Date, "now").mockReturnValue(createdAt);
  try {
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
        status: opts.status ?? "pending",
        statusUpdatedAt: createdAt,
      })
    );
    return { clientId, freelancerId, orderId, paymentId, razorpayOrderId };
  } finally {
    nowSpy.mockRestore();
  }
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
      ageMs: 0,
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

  it("funds a newer captured payment within two runs behind 60 old pending rows", async () => {
    const t = convexTest(schema, modules);
    const oldRows = [];
    for (let i = 0; i < 60; i += 1) {
      oldRows.push(
        await seedPendingPayment(t, {
          ageMs: 3 * 60 * 60 * 1000,
          razorpayOrderId: `order_cron_old_${i}`,
        })
      );
    }
    const newer = await seedPendingPayment(t, {
      ageMs: 30 * 60 * 1000,
      razorpayOrderId: "order_cron_newer",
    });
    const fetchMock = stubRazorpayOrderPayments((url) =>
      url.includes("/orders/order_cron_newer/payments")
        ? [
            {
              id: "pay_cron_newer",
              order_id: "order_cron_newer",
              status: "captured",
              amount: 100_000,
              currency: "INR",
            },
          ]
        : []
    );

    await t.action(internal.paymentActions.reconcilePendingPayments, {});
    await drain(t);

    expect((await t.run((ctx) => ctx.db.get(newer.paymentId)))!.status).toBe(
      "pending"
    );
    const afterFirst = await t.run((ctx) => ctx.db.query("payments").collect());
    expect(afterFirst.filter((row) => row.lastReconciledAt !== undefined)).toHaveLength(
      50
    );

    await t.action(internal.paymentActions.reconcilePendingPayments, {});
    await drain(t);

    const funded = (await t.run((ctx) => ctx.db.get(newer.paymentId)))!;
    expect(funded.status).toBe("funded");
    expect(funded.razorpayPaymentId).toBe("pay_cron_newer");
    expect((await t.run((ctx) => ctx.db.get(newer.orderId)))!.status).toBe("active");
    expect(
      fetchMock.mock.calls.some(([url]) =>
        String(url).includes("/orders/order_cron_newer/payments")
      )
    ).toBe(true);
    // Old rows never captured are still pending.
    const oldest = (await t.run((ctx) => ctx.db.get(oldRows[0].paymentId)))!;
    expect(oldest.status).toBe("pending");
  });

  it("funds a failed payment that Razorpay later shows as captured", async () => {
    const t = convexTest(schema, modules);
    const failed = await seedPendingPayment(t, {
      status: "failed",
      razorpayOrderId: "order_cron_failed",
    });
    stubRazorpayOrderPayments((url) =>
      url.includes("/orders/order_cron_failed/payments")
        ? [
            {
              id: "pay_after_fail",
              order_id: "order_cron_failed",
              status: "captured",
              amount: 100_000,
              currency: "INR",
            },
          ]
        : []
    );

    await t.action(internal.paymentActions.reconcilePendingPayments, {});
    await drain(t);

    const payment = (await t.run((ctx) => ctx.db.get(failed.paymentId)))!;
    expect(payment.status).toBe("funded");
    expect(payment.razorpayPaymentId).toBe("pay_after_fail");
    expect((await t.run((ctx) => ctx.db.get(failed.orderId)))!.status).toBe("active");
  });

  it("sends the amount mismatch alert only once across two runs", async () => {
    const t = convexTest(schema, modules);
    const mismatch = await seedPendingPayment(t, {
      razorpayOrderId: "order_cron_mismatch",
    });
    stubRazorpayOrderPayments((url) =>
      url.includes("/orders/order_cron_mismatch/payments")
        ? [
            {
              id: "pay_cron_mismatch",
              order_id: "order_cron_mismatch",
              status: "captured",
              amount: 50_000,
              currency: "INR",
            },
          ]
        : []
    );

    await t.action(internal.paymentActions.reconcilePendingPayments, {});
    await drain(t);
    await t.action(internal.paymentActions.reconcilePendingPayments, {});
    await drain(t);

    const jobs = await t.run((ctx) =>
      (ctx.db as any).system.query("_scheduled_functions").collect()
    );
    const mismatchAlerts = jobs.filter(
      (job: any) =>
        String(job.name ?? "").includes("sendAdminAlert") &&
        job.args?.[0]?.subject === "Payment amount mismatch"
    );
    expect(mismatchAlerts).toHaveLength(1);

    const payment = (await t.run((ctx) => ctx.db.get(mismatch.paymentId)))!;
    expect(payment.status).toBe("pending");
    expect(payment.lastReconciledAt).toBeTypeOf("number");
    expect(payment.mismatchAlertedAt).toBeTypeOf("number");
  });

  it("skips Razorpay for rows older than 7 days but still records lastReconciledAt", async () => {
    const t = convexTest(schema, modules);
    const ancient = await seedPendingPayment(t, {
      ageMs: 8 * 24 * 60 * 60 * 1000,
      razorpayOrderId: "order_cron_ancient",
    });
    const fetchMock = stubRazorpayOrderPayments(() => []);

    await t.action(internal.paymentActions.reconcilePendingPayments, {});
    await drain(t);

    expect(fetchMock).not.toHaveBeenCalled();
    const payment = (await t.run((ctx) => ctx.db.get(ancient.paymentId)))!;
    expect(payment.status).toBe("pending");
    expect(payment.lastReconciledAt).toBeTypeOf("number");
  });
});
