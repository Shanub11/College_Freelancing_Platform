import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * An order-linked support request must keep its order id through the contact
 * form and arrive in the admin Tickets queue with the order resolved, so an
 * admin can act without looking the id up by hand.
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

async function drain(t: Harness) {
  for (let i = 0; i < 2; i++) {
    await new Promise((resolve) => setTimeout(resolve, 30));
    await t.finishInProgressScheduledFunctions();
  }
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|contact-session` });
}

async function seedAdmin(t: Harness) {
  const userId = await t.run((ctx) =>
    ctx.db.insert("users", { email: "contact-admin@college.edu" })
  );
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

describe("order context on contact support requests", () => {
  it("stores the order id and shows the order in the admin Tickets queue", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t);
    const clientId = await t.run((ctx) =>
      ctx.db.insert("users", { email: "contact-client@college.edu" })
    );
    const freelancerId = await t.run((ctx) =>
      ctx.db.insert("users", { email: "contact-free@college.edu" })
    );
    const orderId = await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId,
        freelancerId,
        title: "Landing page build",
        description: "Build a marketing landing page",
        price: 5000,
        deliveryTime: 3,
        status: "active",
      })
    );

    // Exactly what ContactPage submits after navigating from an order card.
    const messageId = await asUser(t, clientId).mutation(
      api.contact.submitContactForm,
      {
        name: "Client Tester",
        email: "contact-client@college.edu",
        subject: "Payment & Billing",
        message: "The escrow payment for this order has not been released yet.",
        orderId: String(orderId),
        source: "dashboard",
      }
    );
    await drain(t);

    const stored = (await t.run((ctx) => ctx.db.get(messageId)))!;
    expect(stored.orderId).toBe(String(orderId));

    const queue = await asUser(t, adminId).query(api.disputes.getOpenTickets, {});
    const ticket = queue.support.find((row) => row._id === messageId)!;
    expect(ticket).toBeTruthy();
    expect(ticket.orderId).toBe(String(orderId));
    // The queue resolves the id to the actual order so the UI can show a title.
    expect(ticket.order).toMatchObject({
      _id: orderId,
      title: "Landing page build",
      status: "active",
    });
  });

  it("does not invent an order for a free-form or unknown reference", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t);
    const clientId = await t.run((ctx) =>
      ctx.db.insert("users", { email: "contact-client2@college.edu" })
    );

    const messageId = await asUser(t, clientId).mutation(
      api.contact.submitContactForm,
      {
        name: "Client Two",
        email: "contact-client2@college.edu",
        subject: "General Inquiry",
        message: "I have a general question about my account settings.",
        projectId: "PRJ-2024-XXXXX",
        orderId: "not-a-real-order-id",
        source: "dashboard",
      }
    );
    await drain(t);

    const queue = await asUser(t, adminId).query(api.disputes.getOpenTickets, {});
    const ticket = queue.support.find((row) => row._id === messageId)!;
    expect(ticket.orderId).toBe("not-a-real-order-id");
    expect(ticket.order).toBeNull();
    expect(ticket.project).toBeNull();
  });
});
