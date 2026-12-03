import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
import { internal } from "../convex/_generated/api";

/**
 * Pre-launch hardening: single-claim escrow settlement, server-side suspension
 * enforcement, anonymous abuse throttling, ops alerting and complete erasure of
 * a deleted account's messages/attachments.
 */

const modules = import.meta.glob("../convex/**/*.ts");
const originalBrevoKey = process.env.BREVO_API_KEY;
const originalAdminEmails = process.env.ADMIN_EMAILS;

beforeEach(() => {
  delete process.env.BREVO_API_KEY;
  process.env.ADMIN_EMAILS = "ops@collegegig.in";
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
  for (let i = 0; i < 2; i++) {
    await new Promise((resolve) => setTimeout(resolve, 30));
    await t.finishInProgressScheduledFunctions();
  }
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|test-session` });
}

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function seedProfile(
  t: Harness,
  userId: any,
  overrides: Record<string, unknown> = {}
) {
  return await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType: "freelancer",
      firstName: "Test",
      lastName: "User",
      isVerified: true,
      totalReviews: 0,
      ...overrides,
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
      status: "active",
    })
  );
}

async function seedFundedPayment(t: Harness, orderId: any) {
  return await t.run((ctx) =>
    ctx.db.insert("payments", {
      orderId,
      razorpayOrderId: "order_test_1",
      razorpayPaymentId: "pay_test_1",
      amount: 1000,
      status: "funded",
    })
  );
}

describe("escrow settlement idempotency", () => {
  it("allows exactly one release claim and is idempotent once released", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "escrow-client@college.edu");
    const freelancerId = await seedUser(t, "escrow-freelancer@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId);
    const paymentId = await seedFundedPayment(t, orderId);

    const first = await t.mutation(internal.payments.claimEscrowRelease, {
      paymentId,
    });
    expect(first.claimed).toBe(true);

    // Second completion path (auto-complete timer, admin resolve, double click)
    // must not be able to start a second Razorpay transfer.
    const second = await t.mutation(internal.payments.claimEscrowRelease, {
      paymentId,
    });
    expect(second.claimed).toBe(false);
    expect(second.reason).toBe("release_in_progress");

    await t.mutation(internal.payments.markAsReleased, {
      paymentId,
      razorpayTransferId: "trf_test_1",
    });

    const payment = await t.run((ctx) => ctx.db.get(paymentId));
    expect(payment!.status).toBe("released");
    expect(payment!.razorpayTransferId).toBe("trf_test_1");

    const third = await t.mutation(internal.payments.claimEscrowRelease, {
      paymentId,
    });
    expect(third.claimed).toBe(false);
    expect(third.reason).toBe("already_released");

    // A successful release now queues the payout email; settle it here so the
    // zero-delay job cannot overlap a later test's transaction.
    await drain(t);
  });

  it("releases a failed claim back to funded for a retry, once", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "retry-client@college.edu");
    const freelancerId = await seedUser(t, "retry-freelancer@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId);
    const paymentId = await seedFundedPayment(t, orderId);

    await t.mutation(internal.payments.claimEscrowRelease, { paymentId });
    await t.mutation(internal.payments.revertEscrowClaim, {
      paymentId,
      from: "releasing",
    });
    const retry = await t.mutation(internal.payments.claimEscrowRelease, {
      paymentId,
    });
    expect(retry.claimed).toBe(true);
  });

  it("cannot mark a refunded payment as released", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "guard-client@college.edu");
    const freelancerId = await seedUser(t, "guard-freelancer@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId);
    const paymentId = await t.run((ctx) =>
      ctx.db.insert("payments", {
        orderId,
        razorpayOrderId: "order_guard",
        amount: 1000,
        status: "refunded",
      })
    );

    await expect(
      t.mutation(internal.payments.markAsReleased, { paymentId })
    ).rejects.toThrow(/cannot mark payment as released/i);
  });

  it("allows only one refund claim", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "refund-client@college.edu");
    const freelancerId = await seedUser(t, "refund-freelancer@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId);
    const paymentId = await seedFundedPayment(t, orderId);

    const first = await t.mutation(internal.payments.claimEscrowRefund, {
      paymentId,
    });
    const second = await t.mutation(internal.payments.claimEscrowRefund, {
      paymentId,
    });
    expect(first.claimed).toBe(true);
    expect(second.claimed).toBe(false);
    expect(second.reason).toBe("refund_in_progress");
  });
});

describe("server-side suspension enforcement", () => {
  it("blocks marketplace writes from a suspended account with no side effects", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "suspended@college.edu");
    await seedProfile(t, userId, { isSuspended: true, userType: "client" });

    await expect(
      asUser(t, userId).mutation(api.projects.createProject, {
        title: "A suspended client project",
        description:
          "This description is long enough to pass the fifty character minimum.",
        category: "design",
        deadline: Date.now() + 86_400_000,
        skills: [],
      })
    ).rejects.toThrow(/suspended/i);

    const projects = await t.run((ctx) =>
      ctx.db.query("projectRequests").collect()
    );
    expect(projects).toHaveLength(0);
  });

  it("blocks suspended senders from messaging and leaves the thread untouched", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "susp-client@college.edu");
    const freelancerId = await seedUser(t, "susp-freelancer@college.edu");
    await seedProfile(t, clientId, { isSuspended: true, userType: "client" });
    await seedProfile(t, freelancerId);

    const conversationId = await t.run((ctx) =>
      ctx.db.insert("conversations", {
        clientId,
        freelancerId,
        participant1Id: clientId,
        participant2Id: freelancerId,
        updatedAt: Date.now(),
        clientUnreadCount: 0,
        freelancerUnreadCount: 0,
      })
    );

    await expect(
      asUser(t, clientId).mutation(api.chat.sendMessage, {
        conversationId,
        text: "This message must never be stored.",
      })
    ).rejects.toThrow(/suspended/i);

    const messages = await t.run((ctx) => ctx.db.query("messages").collect());
    expect(messages).toHaveLength(0);
  });

  it("still lets a suspended user open a support ticket to appeal", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "appeal@college.edu");
    await seedProfile(t, userId, { isSuspended: true, userType: "client" });

    const disputeId = await asUser(t, userId).mutation(api.disputes.openDispute, {
      reason: "I believe my suspension was applied to the wrong account.",
    });
    expect(disputeId).toBeTruthy();
    await drain(t);
  });
});

describe("anonymous abuse throttling", () => {
  it("limits public contact submissions per address", async () => {
    const t = convexTest(schema, modules);

    const submit = () =>
      t.mutation(api.contact.submitContactForm, {
        name: "Anonymous",
        email: "flood@example.com",
        subject: "Question",
        message: "This is a long enough message for the contact form.",
        source: "landing",
      });

    await submit();
    await submit();
    await submit();

    await expect(submit()).rejects.toThrow(/3 messages per hour/i);

    const rows = await t.run((ctx) => ctx.db.query("contactMessages").collect());
    expect(rows).toHaveLength(3);
    await drain(t);
  });

  it("does not let a different address inherit another address's throttle", async () => {
    const t = convexTest(schema, modules);

    for (let i = 0; i < 3; i++) {
      await t.mutation(api.contact.submitContactForm, {
        name: "Anonymous",
        email: "first@example.com",
        subject: "Question",
        message: "This is a long enough message for the contact form.",
        source: "landing",
      });
    }

    const other = await t.mutation(api.contact.submitContactForm, {
      name: "Anonymous",
      email: "second@example.com",
      subject: "Question",
      message: "This is a long enough message for the contact form.",
      source: "landing",
    });
    expect(other).toBeTruthy();
    await drain(t);
  });
});

describe("account deletion erasure", () => {
  it("removes the deleted user's messages and attachments, keeping the other party's", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "delete-client@college.edu");
    const freelancerId = await seedUser(t, "delete-freelancer@college.edu");
    await seedProfile(t, clientId, { userType: "client" });
    await seedProfile(t, freelancerId);

    const storageId = await t.run((ctx) =>
      ctx.storage.store(new Blob(["private attachment"]))
    );

    const conversationId = await t.run((ctx) =>
      ctx.db.insert("conversations", {
        clientId,
        freelancerId,
        participant1Id: clientId,
        participant2Id: freelancerId,
        lastMessage: "Client's final words",
        updatedAt: Date.now(),
        clientUnreadCount: 0,
        freelancerUnreadCount: 0,
      })
    );

    await t.run(async (ctx) => {
      await ctx.db.insert("messages", {
        conversationId,
        senderId: clientId,
        text: "encrypted-client-message",
        createdAt: Date.now(),
        seen: true,
        attachment: storageId,
        isEncrypted: true,
      });
      await ctx.db.insert("messages", {
        conversationId,
        senderId: freelancerId,
        text: "encrypted-freelancer-message",
        createdAt: Date.now() + 1,
        seen: true,
        isEncrypted: true,
      });
    });

    await t.mutation(internal.accounts.performAccountDeletion, {
      userId: clientId,
    });

    const messages = await t.run((ctx) => ctx.db.query("messages").collect());
    expect(messages).toHaveLength(1);
    expect(messages[0].senderId).toBe(freelancerId);

    const conversation = await t.run((ctx) => ctx.db.get(conversationId));
    expect(conversation!.lastMessage).toBeUndefined();

    const profile = await t.run(async (ctx) =>
      ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", clientId))
        .unique()
    );
    expect(profile!.firstName).toBe("Deleted");
    expect(profile!.deletedAt).toBeTypeOf("number");

    const file = await t.run((ctx) => ctx.db.system.get(storageId));
    expect(file).toBeNull();
  });
});
