import { describe, expect, it } from "vitest";
import { convexTest } from "convex-test";
import schema from "../convex/schema";
import { internal } from "../convex/_generated/api";

const modules = import.meta.glob("../convex/**/*.ts");

describe("razorpay webhook idempotency", () => {
  it("claims an event once and rejects the duplicate", async () => {
    const t = convexTest(schema, modules);

    const first = await t.mutation(internal.payments.claimRazorpayWebhookEvent, {
      eventId: "evt_1",
      eventType: "payment.captured",
    });
    const second = await t.mutation(internal.payments.claimRazorpayWebhookEvent, {
      eventId: "evt_1",
      eventType: "payment.captured",
    });

    expect(first).toBe(true);
    expect(second).toBe(false);

    const rows = await t.run(async (ctx) =>
      ctx.db.query("razorpayWebhookEvents").collect()
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].eventId).toBe("evt_1");
  });

  it("allows a failed event to be reclaimed after release", async () => {
    const t = convexTest(schema, modules);

    await t.mutation(internal.payments.claimRazorpayWebhookEvent, {
      eventId: "evt_2",
      eventType: "payment.captured",
    });
    const duplicate = await t.mutation(
      internal.payments.claimRazorpayWebhookEvent,
      { eventId: "evt_2", eventType: "payment.captured" }
    );
    expect(duplicate).toBe(false);

    // Processing failed after the claim: the handler releases it so Razorpay's
    // retry is not skipped as a duplicate.
    await t.mutation(internal.payments.releaseRazorpayWebhookEvent, {
      eventId: "evt_2",
    });

    const retried = await t.mutation(
      internal.payments.claimRazorpayWebhookEvent,
      { eventId: "evt_2", eventType: "payment.captured" }
    );
    expect(retried).toBe(true);

    const rows = await t.run(async (ctx) =>
      ctx.db.query("razorpayWebhookEvents").collect()
    );
    expect(rows).toHaveLength(1);
  });

  it("keeps distinct events separate", async () => {
    const t = convexTest(schema, modules);

    await t.mutation(internal.payments.claimRazorpayWebhookEvent, {
      eventId: "evt_a",
      eventType: "payment.captured",
    });
    const other = await t.mutation(
      internal.payments.claimRazorpayWebhookEvent,
      { eventId: "evt_b", eventType: "payment.captured" }
    );

    expect(other).toBe(true);
    const rows = await t.run(async (ctx) =>
      ctx.db.query("razorpayWebhookEvents").collect()
    );
    expect(rows).toHaveLength(2);
  });
});
