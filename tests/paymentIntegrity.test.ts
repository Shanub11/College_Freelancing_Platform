import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";

/**
 * Money-integrity rules for the capture webhook:
 * - the captured amount/currency must match the server-created payment row;
 * - the delivery clock starts when the money lands;
 * - a second capture for an already-funded (or closed) order is refunded, not
 *   silently kept;
 * - settlement helpers always see the payment that actually holds the money.
 */

const razorpay = vi.hoisted(() => ({
  refund: vi.fn(),
  transfer: vi.fn(),
}));

vi.mock("razorpay", () => ({
  default: class MockRazorpay {
    payments = { refund: razorpay.refund, transfer: razorpay.transfer };
    transfers = { create: razorpay.transfer };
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
  razorpay.refund.mockReset().mockResolvedValue({ id: "rfnd_integrity_1" });
  razorpay.transfer.mockReset().mockResolvedValue({ id: "trf_integrity_1" });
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

async function seedProfiles(t: Harness, clientId: any, freelancerId: any) {
  await t.run((ctx) => ctx.db.insert("profiles", {
    userId: clientId,
    userType: "client",
    firstName: "Client",
    lastName: "Tester",
    isVerified: true,
    totalReviews: 0,
  }));
  await t.run((ctx) => ctx.db.insert("profiles", {
    userId: freelancerId,
    userType: "freelancer",
    firstName: "Free",
    lastName: "Lancer",
    isVerified: true,
    totalReviews: 0,
    isPayoutReady: true,
    razorpayAccountId: "acc_integrity",
    payoutOnboardingStatus: "activated",
  }));
}

async function seedOrder(t: Harness, clientId: any, freelancerId: any) {
  return await t.run((ctx) =>
    ctx.db.insert("orders", {
      clientId,
      freelancerId,
      title: "Landing page build",
      description: "Build a marketing landing page",
      price: 1000,
      deliveryTime: 5,
      status: "pending_payment",
    })
  );
}

async function seedPayment(
  t: Harness,
  orderId: any,
  razorpayOrderId: string,
  razorpayPaymentId?: string
) {
  return await t.run((ctx) =>
    ctx.db.insert("payments", {
      orderId,
      razorpayOrderId,
      razorpayPaymentId,
      amount: 1000,
      status: "pending",
    })
  );
}

describe("payment capture integrity", () => {
  it("starts the delivery deadline when the payment is funded", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "deadline-client@college.edu");
    const freelancerId = await seedUser(t, "deadline-freelancer@college.edu");
    await seedProfiles(t, clientId, freelancerId);
    const orderId = await seedOrder(t, clientId, freelancerId);
    const paymentId = await seedPayment(t, orderId, "order_deadline_1");

    const before = Date.now();
    await t.mutation(internal.payments.markAsFunded, {
      razorpayOrderId: "order_deadline_1",
      razorpayPaymentId: "pay_deadline_1",
      amount: 100_000,
      currency: "INR",
    });

    const payment = (await t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(payment.status).toBe("funded");
    expect(payment.razorpayPaymentId).toBe("pay_deadline_1");

    const order = (await t.run((ctx) => ctx.db.get(orderId)))!;
    expect(order.status).toBe("active");
    // Five-day delivery window, starting at capture.
    expect(order.deadline).toBeGreaterThanOrEqual(
      before + 5 * 24 * 60 * 60 * 1000
    );
    expect(order.deadline).toBeLessThanOrEqual(
      Date.now() + 5 * 24 * 60 * 60 * 1000 + 1000
    );

    await drain(t);
  });

  it("does not activate an order when the captured amount does not match", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "mismatch-client@college.edu");
    const freelancerId = await seedUser(t, "mismatch-freelancer@college.edu");
    await seedProfiles(t, clientId, freelancerId);
    const orderId = await seedOrder(t, clientId, freelancerId);
    const paymentId = await seedPayment(t, orderId, "order_mismatch_1");

    await t.mutation(internal.payments.markAsFunded, {
      razorpayOrderId: "order_mismatch_1",
      razorpayPaymentId: "pay_mismatch_1",
      amount: 1,
      currency: "INR",
    });

    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("pending");
    const order = (await t.run((ctx) => ctx.db.get(orderId)))!;
    expect(order.status).toBe("pending_payment");
    expect(order.deadline).toBeUndefined();

    const notes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", freelancerId))
        .collect()
    );
    expect(notes.filter((row) => row.type === "payment_received")).toHaveLength(0);

    await drain(t);
  });

  it("refunds a second capture for an order that is already funded", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "dupe-client@college.edu");
    const freelancerId = await seedUser(t, "dupe-freelancer@college.edu");
    await seedProfiles(t, clientId, freelancerId);
    const orderId = await seedOrder(t, clientId, freelancerId);

    const firstPaymentId = await seedPayment(t, orderId, "order_dupe_first");
    await t.mutation(internal.payments.markAsFunded, {
      razorpayOrderId: "order_dupe_first",
      razorpayPaymentId: "pay_dupe_first",
      amount: 100_000,
      currency: "INR",
    });

    // A retried checkout whose capture arrives after the first one succeeded.
    const secondPaymentId = await seedPayment(t, orderId, "order_dupe_second");
    await t.mutation(internal.payments.markAsFunded, {
      razorpayOrderId: "order_dupe_second",
      razorpayPaymentId: "pay_dupe_second",
      amount: 100_000,
      currency: "INR",
    });
    expect((await t.run((ctx) => ctx.db.get(secondPaymentId)))!.status).toBe(
      "refunding"
    );

    await drain(t);

    // The extra charge is returned, the real escrow is untouched.
    expect(razorpay.refund).toHaveBeenCalledTimes(1);
    expect(razorpay.refund).toHaveBeenCalledWith("pay_dupe_second", {
      amount: 100_000,
    });
    expect((await t.run((ctx) => ctx.db.get(secondPaymentId)))!.status).toBe(
      "refunded"
    );
    expect((await t.run((ctx) => ctx.db.get(firstPaymentId)))!.status).toBe(
      "funded"
    );
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("active");
  });

  it("settles against the funded payment, not an abandoned checkout", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "pick-client@college.edu");
    const freelancerId = await seedUser(t, "pick-freelancer@college.edu");
    await seedProfiles(t, clientId, freelancerId);
    const orderId = await seedOrder(t, clientId, freelancerId);

    // An abandoned first attempt, then a successful retry.
    await seedPayment(t, orderId, "order_pick_abandoned");
    const fundedId = await seedPayment(t, orderId, "order_pick_funded");
    await t.run((ctx) => ctx.db.patch(fundedId, { status: "funded" }));

    const selected = await t.query(internal.payments.getPaymentByOrderId, {
      orderId,
    });
    expect(selected!._id).toBe(fundedId);

    await drain(t);
  });
});
