import { createHmac } from "node:crypto";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";

/**
 * Razorpay webhook handling through the real HTTP route: HMAC verification,
 * idempotency via `razorpayWebhookEvents`, and mapping of the events whose
 * state this app stores (payment failure, refunds, Route transfers).
 *
 * The secret is read when `convex/razorpay.ts` is first loaded, so it is set
 * before any harness is created.
 */

const WEBHOOK_SECRET = "whsec_test_secret";
process.env.RAZORPAY_WEBHOOK_SECRET = WEBHOOK_SECRET;
process.env.RAZORPAY_KEY_ID = "rzp_test_key";
process.env.RAZORPAY_KEY_SECRET = "rzp_test_secret";
delete process.env.BREVO_API_KEY;

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

beforeEach(() => {
  delete process.env.BREVO_API_KEY;
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function drain(t: Harness) {
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 30));
    await t.finishInProgressScheduledFunctions();
  }
}

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function seedOrderAndPayment(
  t: Harness,
  opts: {
    status: "pending" | "funded" | "releasing";
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
  }
) {
  const clientId = await seedUser(t, `wh-client-${Math.random()}@college.edu`);
  const freelancerId = await seedUser(t, `wh-free-${Math.random()}@college.edu`);
  const orderId = await t.run((ctx) =>
    ctx.db.insert("orders", {
      clientId,
      freelancerId,
      title: "Landing page build",
      description: "Build a marketing landing page",
      price: 1000,
      deliveryTime: 3,
      status: opts.status === "pending" ? "pending_payment" : "active",
    })
  );
  const paymentId = await t.run((ctx) =>
    ctx.db.insert("payments", {
      orderId,
      razorpayOrderId: opts.razorpayOrderId ?? "order_wh_1",
      razorpayPaymentId: opts.razorpayPaymentId,
      amount: 1000,
      status: opts.status,
      statusUpdatedAt: Date.now(),
      settlementIntent: opts.status === "releasing" ? "release" : undefined,
    })
  );
  return { clientId, freelancerId, orderId, paymentId };
}

function sign(body: string, secret = WEBHOOK_SECRET) {
  return createHmac("sha256", secret).update(body).digest("hex");
}

async function postEvent(
  t: Harness,
  event: Record<string, unknown>,
  signature?: string,
  eventId?: string
) {
  const body = JSON.stringify(event);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-razorpay-signature": signature ?? sign(body),
  };
  if (eventId) headers["x-razorpay-event-id"] = eventId;
  return t.fetch("/razorpay", {
    method: "POST",
    headers,
    body,
  });
}

describe("razorpay webhook", () => {
  it("rejects a bad signature without recording anything", async () => {
    const t = convexTest(schema, modules);
    await seedOrderAndPayment(t, { status: "pending", razorpayOrderId: "order_sig" });

    const response = await postEvent(
      t,
      {
        id: "evt_bad_sig",
        event: "payment.failed",
        payload: { payment: { entity: { id: "pay_sig", order_id: "order_sig" } } },
      },
      "00".repeat(32)
    );

    expect(response.status).toBe(401);
    expect(
      await t.run((ctx) => ctx.db.query("razorpayWebhookEvents").collect())
    ).toHaveLength(0);
    await drain(t);
  });

  it("records a failed payment and notifies the client, once per event", async () => {
    const t = convexTest(schema, modules);
    const { clientId, paymentId } = await seedOrderAndPayment(t, {
      status: "pending",
      razorpayOrderId: "order_fail_1",
    });

    const event = {
      id: "evt_payment_failed_1",
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_fail_1",
            order_id: "order_fail_1",
            error_description: "Card declined",
          },
        },
      },
    };

    const first = await postEvent(t, event);
    const duplicate = await postEvent(t, event);
    expect(first.status).toBe(200);
    expect(duplicate.status).toBe(200);

    const payment = (await t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(payment.status).toBe("failed");
    expect(payment.razorpayPaymentId).toBe("pay_fail_1");

    const notes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", clientId))
        .collect()
    );
    expect(notes.filter((row) => row.type === "payment_failed")).toHaveLength(1);

    const events = await t.run((ctx) =>
      ctx.db.query("razorpayWebhookEvents").collect()
    );
    expect(events).toHaveLength(1);
    await drain(t);
  });

  it("applies a full dashboard refund and cancels the order", async () => {
    const t = convexTest(schema, modules);
    const { clientId, orderId, paymentId } = await seedOrderAndPayment(t, {
      status: "funded",
      razorpayOrderId: "order_refund_full",
      razorpayPaymentId: "pay_refund_full",
    });

    const response = await postEvent(t, {
      id: "evt_refund_full",
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: "rfnd_full",
            payment_id: "pay_refund_full",
            amount: 100_000,
            status: "processed",
          },
        },
      },
    });
    expect(response.status).toBe(200);

    const payment = (await t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(payment.status).toBe("refunded");
    expect(payment.razorpayRefundId).toBe("rfnd_full");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("cancelled");

    const notes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", clientId))
        .collect()
    );
    expect(notes.some((row) => row.type === "refund_processed")).toBe(true);

    // A redelivery must not add a second notification.
    await postEvent(t, {
      id: "evt_refund_full",
      event: "refund.processed",
      payload: {
        refund: {
          entity: {
            id: "rfnd_full",
            payment_id: "pay_refund_full",
            amount: 100_000,
            status: "processed",
          },
        },
      },
    });
    const after = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", clientId))
        .collect()
    );
    expect(after.filter((row) => row.type === "refund_processed")).toHaveLength(1);
    await drain(t);
  });

  it("records a partial dashboard refund without cancelling the order", async () => {
    const t = convexTest(schema, modules);
    const { orderId, paymentId } = await seedOrderAndPayment(t, {
      status: "funded",
      razorpayOrderId: "order_refund_partial",
      razorpayPaymentId: "pay_refund_partial",
    });

    await postEvent(t, {
      id: "evt_refund_partial",
      event: "refund.created",
      payload: {
        refund: {
          entity: {
            id: "rfnd_partial",
            payment_id: "pay_refund_partial",
            amount: 40_000,
            status: "processed",
          },
        },
      },
    });

    const payment = (await t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(payment.status).toBe("partially_refunded");
    expect(payment.refundedAmount).toBe(400);
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("active");
    await drain(t);
  });

  it("marks a releasing payment released when the transfer is processed", async () => {
    const t = convexTest(schema, modules);
    const { freelancerId, paymentId } = await seedOrderAndPayment(t, {
      status: "releasing",
      razorpayOrderId: "order_transfer",
      razorpayPaymentId: "pay_transfer",
    });

    const response = await postEvent(t, {
      id: "evt_transfer_processed",
      event: "transfer.processed",
      payload: {
        transfer: {
          entity: { id: "trf_wh_1", source: "pay_transfer", status: "processed" },
        },
      },
    });
    expect(response.status).toBe(200);

    const payment = (await t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(payment.status).toBe("released");
    expect(payment.razorpayTransferId).toBe("trf_wh_1");

    const notes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", freelancerId))
        .collect()
    );
    expect(notes.some((row) => row.type === "funds_released")).toBe(true);
    await drain(t);
  });

  it("reverts a releasing payment when the transfer fails, so it can be retried", async () => {
    const t = convexTest(schema, modules);
    const { paymentId } = await seedOrderAndPayment(t, {
      status: "releasing",
      razorpayOrderId: "order_transfer_fail",
      razorpayPaymentId: "pay_transfer_fail",
    });

    await postEvent(t, {
      id: "evt_transfer_failed",
      event: "transfer.failed",
      payload: {
        transfer: {
          entity: { id: "trf_failed", source: "pay_transfer_fail", status: "failed" },
        },
      },
    });

    const payment = (await t.run((ctx) => ctx.db.get(paymentId)))!;
    expect(payment.status).toBe("funded");
    expect(payment.settlementIntent).toBeUndefined();
    await drain(t);
  });

  it("acknowledges unknown event types without throwing", async () => {
    const t = convexTest(schema, modules);
    const response = await postEvent(t, {
      id: "evt_unknown",
      event: "order.paid",
      payload: {},
    });
    expect(response.status).toBe(200);
    await drain(t);
  });

  it("processes two different events for one payment when each has its own event id header", async () => {
    const t = convexTest(schema, modules);
    const { paymentId } = await seedOrderAndPayment(t, {
      status: "funded",
      razorpayOrderId: "order_two_refunds",
      razorpayPaymentId: "pay_two_refunds",
    });

    // Two refund events for the same payment. The body has no event id, so the
    // x-razorpay-event-id header is what keeps them distinct.
    const first = {
      event: "refund.created",
      payload: {
        payment: { entity: { id: "pay_two_refunds" } },
        refund: {
          entity: {
            id: "rfnd_first",
            payment_id: "pay_two_refunds",
            amount: 40_000,
            status: "created",
          },
        },
      },
    };
    const second = {
      event: "refund.created",
      payload: {
        payment: { entity: { id: "pay_two_refunds" } },
        refund: {
          entity: {
            id: "rfnd_second",
            payment_id: "pay_two_refunds",
            amount: 20_000,
            status: "created",
          },
        },
      },
    };

    expect((await postEvent(t, first, undefined, "evt_refund_first")).status).toBe(200);
    expect((await postEvent(t, second, undefined, "evt_refund_second")).status).toBe(200);

    const events = await t.run((ctx) =>
      ctx.db.query("razorpayWebhookEvents").collect()
    );
    expect(events.map((row) => row.eventId).sort()).toEqual([
      "evt_refund_first",
      "evt_refund_second",
    ]);
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe(
      "partially_refunded"
    );
    await drain(t);
  });

  it("processes the same event twice only once using the event id header", async () => {
    const t = convexTest(schema, modules);
    const { clientId, paymentId } = await seedOrderAndPayment(t, {
      status: "pending",
      razorpayOrderId: "order_dup_header",
    });

    const event = {
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_dup_header",
            order_id: "order_dup_header",
            error_description: "Card declined",
          },
        },
      },
    };

    expect((await postEvent(t, event, undefined, "evt_dup_header")).status).toBe(200);
    expect((await postEvent(t, event, undefined, "evt_dup_header")).status).toBe(200);

    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("failed");
    const events = await t.run((ctx) =>
      ctx.db.query("razorpayWebhookEvents").collect()
    );
    expect(events).toHaveLength(1);
    expect(events[0].eventId).toBe("evt_dup_header");
    const notes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", clientId))
        .collect()
    );
    expect(notes.filter((row) => row.type === "payment_failed")).toHaveLength(1);
    await drain(t);
  });

  it("falls back to event type and body hash when the event id header is missing", async () => {
    const t = convexTest(schema, modules);
    await seedOrderAndPayment(t, {
      status: "pending",
      razorpayOrderId: "order_body_hash",
    });

    const event = {
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_body_hash",
            order_id: "order_body_hash",
            error_description: "Card declined",
          },
        },
      },
    };
    const differentEvent = {
      event: "payment.failed",
      payload: {
        payment: {
          entity: {
            id: "pay_body_hash",
            order_id: "order_body_hash",
            error_description: "Insufficient funds",
          },
        },
      },
    };

    await postEvent(t, event);
    await postEvent(t, event);
    await postEvent(t, differentEvent);

    const events = await t.run((ctx) =>
      ctx.db.query("razorpayWebhookEvents").collect()
    );
    expect(events).toHaveLength(2);
    expect(events.every((row) => row.eventId.startsWith("payment.failed:"))).toBe(
      true
    );
    await drain(t);
  });
});
