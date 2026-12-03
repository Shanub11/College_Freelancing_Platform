import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
import { internal } from "../convex/_generated/api";

/**
 * Notification coverage for payment-state and dispute events: each event must
 * write exactly one row for the correct recipient and none for the person who
 * triggered it. Message and review events are covered in notifications.test.ts
 * and reviewNotifications.test.ts.
 */

const modules = import.meta.glob("../convex/**/*.ts");
const originalBrevoKey = process.env.BREVO_API_KEY;
const originalAdminEmails = process.env.ADMIN_EMAILS;

beforeEach(() => {
  delete process.env.BREVO_API_KEY;
  delete process.env.ADMIN_EMAILS;
});
afterEach(() => {
  if (originalBrevoKey !== undefined) process.env.BREVO_API_KEY = originalBrevoKey;
  if (originalAdminEmails !== undefined) {
    process.env.ADMIN_EMAILS = originalAdminEmails;
  } else {
    delete process.env.ADMIN_EMAILS;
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

async function seedProfile(t: Harness, userId: any, userType: "client" | "freelancer") {
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType,
      firstName: userType === "client" ? "Client" : "Freelancer",
      lastName: "Tester",
      isVerified: true,
      totalReviews: 0,
      // Deliberately present to prove notifications never echo KYC fields.
      bankAccountHolderName: "PAN ABCDE1234F",
      bankIfsc: "HDFC0001234",
      bankAccountLast4: "9876",
    })
  );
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
      status: "pending_payment",
    })
  );
}

async function seedPayment(
  t: Harness,
  orderId: any,
  status: "pending" | "funded" = "pending"
) {
  return await t.run((ctx) =>
    ctx.db.insert("payments", {
      orderId,
      razorpayOrderId: "order_notify_1",
      razorpayPaymentId: "pay_notify_1",
      amount: 1000,
      status,
    })
  );
}

async function notificationsFor(t: Harness, userId: any) {
  return await t.run((ctx) =>
    ctx.db
      .query("notifications")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
  );
}

describe("payment-state notifications", () => {
  it("notifies only the freelancer when payment is funded", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "pay-client@college.edu");
    const freelancerId = await seedUser(t, "pay-freelancer@college.edu");
    await seedProfile(t, clientId, "client");
    await seedProfile(t, freelancerId, "freelancer");
    const orderId = await seedOrder(t, clientId, freelancerId);
    await seedPayment(t, orderId, "pending");

    await t.mutation(internal.payments.markAsFunded, {
      razorpayOrderId: "order_notify_1",
      razorpayPaymentId: "pay_notify_1",
    });

    const freelancerRows = await notificationsFor(t, freelancerId);
    const clientRows = await notificationsFor(t, clientId);
    expect(freelancerRows.filter((row) => row.type === "payment_received")).toHaveLength(1);
    expect(clientRows).toHaveLength(0);

    await drain(t);
  });

  it("notifies only the freelancer once when escrow is released", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "rel-client@college.edu");
    const freelancerId = await seedUser(t, "rel-freelancer@college.edu");
    await seedProfile(t, clientId, "client");
    await seedProfile(t, freelancerId, "freelancer");
    const orderId = await seedOrder(t, clientId, freelancerId);
    const paymentId = await seedPayment(t, orderId, "funded");

    await t.mutation(internal.payments.claimEscrowRelease, { paymentId });
    await t.mutation(internal.payments.markAsReleased, {
      paymentId,
      razorpayTransferId: "trf_notify_1",
    });

    // A duplicate settle (retry, double click, late timer) must not add a row.
    await t.mutation(internal.payments.markAsReleased, { paymentId });

    const freelancerRows = await notificationsFor(t, freelancerId);
    const clientRows = await notificationsFor(t, clientId);
    const releaseRows = freelancerRows.filter((row) => row.type === "funds_released");
    expect(releaseRows).toHaveLength(1);
    expect(releaseRows[0].link).toBe("/dashboard?tab=earnings");
    expect(clientRows).toHaveLength(0);

    for (const row of releaseRows) {
      expect(row.message).not.toMatch(/ABCDE1234F|HDFC0001234|9876/);
    }

    await drain(t);
  });

  it("notifies only the client once when a refund settles", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "ref-client@college.edu");
    const freelancerId = await seedUser(t, "ref-freelancer@college.edu");
    await seedProfile(t, clientId, "client");
    await seedProfile(t, freelancerId, "freelancer");
    const orderId = await seedOrder(t, clientId, freelancerId);
    const paymentId = await seedPayment(t, orderId, "funded");

    await t.mutation(internal.payments.claimEscrowRefund, { paymentId });
    await t.mutation(internal.payments.markAsRefunded, {
      paymentId,
      razorpayRefundId: "rfnd_notify_1",
    });
    await t.mutation(internal.payments.markAsRefunded, { paymentId });

    const clientRows = await notificationsFor(t, clientId);
    const freelancerRows = await notificationsFor(t, freelancerId);
    const refundRows = clientRows.filter((row) => row.type === "refund_processed");
    expect(refundRows).toHaveLength(1);
    expect(refundRows[0].link).toBe("/dashboard?tab=orders");
    expect(freelancerRows).toHaveLength(0);
    expect(refundRows[0].message).not.toMatch(/ABCDE1234F|HDFC0001234|9876/);

    await drain(t);
  });
});

describe("dispute notifications", () => {
  it("notifies the counter-party and never the person opening the ticket", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "disp-client@college.edu");
    const freelancerId = await seedUser(t, "disp-freelancer@college.edu");
    await seedProfile(t, clientId, "client");
    await seedProfile(t, freelancerId, "freelancer");
    const orderId = await seedOrder(t, clientId, freelancerId);
    await t.run((ctx) => ctx.db.patch(orderId, { status: "active" }));

    await t.withIdentity({ subject: `${clientId}|test-session` }).mutation(
      api.disputes.openDispute,
      {
        orderId,
        reason: "The delivered page is missing the checkout section we agreed on.",
      }
    );

    const freelancerRows = await notificationsFor(t, freelancerId);
    const clientRows = await notificationsFor(t, clientId);
    expect(freelancerRows.filter((row) => row.type === "dispute_opened")).toHaveLength(1);
    expect(clientRows).toHaveLength(0);

    await drain(t);
  });
});
