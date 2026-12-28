import { convexTest } from "convex-test";
import { afterEach, describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * Piece 5: direct hire.
 *
 * The server must take the price and delivery time from the gig, reject a
 * paused, deleted or mismatched gig and an unavailable freelancer, and let the
 * freelancer decline a funded active order with no delivery, refunding once.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

let activeT: Harness | null = null;
function startT() {
  activeT = convexTest(schema, modules);
  return activeT;
}

afterEach(async () => {
  if (!activeT) return;
  for (let i = 0; i < 3; i++) {
    await new Promise((resolve) => setTimeout(resolve, 25));
    await activeT.finishInProgressScheduledFunctions().catch(() => {});
  }
  activeT = null;
});

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function seedClient(t: Harness, email: string) {
  const userId = await seedUser(t, email);
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType: "client",
      firstName: "Client",
      lastName: "Tester",
      isVerified: false,
      totalReviews: 0,
      emailVerified: true,
    })
  );
  return userId;
}

async function seedFreelancer(
  t: Harness,
  email: string,
  overrides: Record<string, unknown> = {}
) {
  const userId = await seedUser(t, email);
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType: "freelancer",
      firstName: "Free",
      lastName: "Lancer",
      isVerified: true,
      totalReviews: 0,
      isPayoutReady: true,
      razorpayAccountId: "acc_direct_test",
      payoutOnboardingStatus: "activated",
      ...overrides,
    })
  );
  return userId;
}

async function seedGig(
  t: Harness,
  freelancerId: any,
  overrides: Record<string, unknown> = {}
) {
  return await t.run((ctx) =>
    ctx.db.insert("gigs", {
      freelancerId,
      title: "Landing page",
      description: "A landing page build",
      category: "dev",
      tags: [],
      basePrice: 2500,
      deliveryTime: 5,
      images: [],
      isActive: true,
      totalOrders: 0,
      ...overrides,
    })
  );
}

async function seedOrder(
  t: Harness,
  clientId: any,
  freelancerId: any,
  overrides: Record<string, unknown> = {}
) {
  return await t.run((ctx) =>
    ctx.db.insert("orders", {
      clientId,
      freelancerId,
      title: "Landing page build",
      description: "Build a marketing landing page",
      price: 1000,
      platformFee: 100,
      freelancerPayout: 900,
      deliveryTime: 3,
      status: "active",
      deadline: Date.now() + 3 * 24 * 60 * 60 * 1000,
      ...overrides,
    })
  );
}

async function seedPayment(
  t: Harness,
  orderId: any,
  status: "pending" | "funded" = "funded"
) {
  return await t.run((ctx) =>
    ctx.db.insert("payments", {
      orderId,
      razorpayOrderId: `order_${Math.random()}`,
      razorpayPaymentId: status === "funded" ? `pay_${Math.random()}` : undefined,
      amount: 1000,
      status,
    })
  );
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|direct-session` });
}

async function scheduledJobs(t: Harness) {
  return await t.run((ctx) =>
    (ctx.db as any).system.query("_scheduled_functions").collect()
  );
}

async function refundJobsFor(t: Harness, orderId: any) {
  const jobs = await scheduledJobs(t);
  return jobs.filter(
    (job: any) =>
      String(job.name).includes("refundPaymentForDispute") &&
      job.args?.[0]?.orderId === orderId
  );
}

describe("direct hire pricing", () => {
  it("takes the price and delivery time from the gig and rejects a client price", async () => {
    const t = startT();
    const clientId = await seedClient(t, "price-client@college.edu");
    const freelancerId = await seedFreelancer(t, "price-freelancer@college.edu");
    const gigId = await seedGig(t, freelancerId, {
      basePrice: 4200,
      deliveryTime: 7,
    });

    // The old client-controlled price arguments are gone.
    await expect(
      asUser(t, clientId).mutation(api.projects.createDirectOrder, {
        freelancerId,
        gigId,
        title: "Landing page build",
        description: "Build the page described in the gig.",
        price: 50,
        deliveryTime: 1,
      } as any)
    ).rejects.toThrow();

    const orderId = await asUser(t, clientId).mutation(
      api.projects.createDirectOrder,
      {
        freelancerId,
        gigId,
        title: "Landing page build",
        description: "Build the page described in the gig.",
      }
    );

    const order = await t.run((ctx) => ctx.db.get(orderId));
    expect(order!.price).toBe(4200);
    expect(order!.deliveryTime).toBe(7);
    expect(order!.platformFee).toBe(Math.round(4200 * 0.1));
    expect(order!.freelancerPayout).toBe(4200 - Math.round(4200 * 0.1));
  });

  it("rejects a paused, deleted or mismatched gig", async () => {
    const t = startT();
    const clientId = await seedClient(t, "gig-client@college.edu");
    const freelancerId = await seedFreelancer(t, "gig-freelancer@college.edu");
    const otherFreelancerId = await seedFreelancer(
      t,
      "other-freelancer@college.edu"
    );

    const pausedGigId = await seedGig(t, freelancerId, { isActive: false });
    await expect(
      asUser(t, clientId).mutation(api.projects.createDirectOrder, {
        freelancerId,
        gigId: pausedGigId,
        title: "Paused gig order",
        description: "The gig is paused and must not be hired.",
      })
    ).rejects.toThrow(/paused|not active/i);

    const otherGigId = await seedGig(t, otherFreelancerId);
    await expect(
      asUser(t, clientId).mutation(api.projects.createDirectOrder, {
        freelancerId,
        gigId: otherGigId,
        title: "Mismatched gig order",
        description: "The gig belongs to a different freelancer.",
      })
    ).rejects.toThrow(/belong|does not match/i);

    const deletedGigId = await seedGig(t, freelancerId);
    await t.run((ctx) => ctx.db.delete(deletedGigId));
    await expect(
      asUser(t, clientId).mutation(api.projects.createDirectOrder, {
        freelancerId,
        gigId: deletedGigId,
        title: "Deleted gig order",
        description: "The gig was deleted and must not be hired.",
      })
    ).rejects.toThrow(/no longer available/i);

    expect(await t.run((ctx) => ctx.db.query("orders").collect())).toHaveLength(0);
  });

  it("rejects a suspended or deleted freelancer", async () => {
    const t = startT();
    const clientId = await seedClient(t, "blocked-client@college.edu");
    const suspendedId = await seedFreelancer(
      t,
      "suspended-freelancer@college.edu",
      { isSuspended: true }
    );
    const suspendedGigId = await seedGig(t, suspendedId);
    await expect(
      asUser(t, clientId).mutation(api.projects.createDirectOrder, {
        freelancerId: suspendedId,
        gigId: suspendedGigId,
        title: "Suspended freelancer order",
        description: "A suspended freelancer must not be hired.",
      })
    ).rejects.toThrow(/suspended/i);

    const deletedId = await seedFreelancer(
      t,
      "deleted-freelancer@college.edu",
      { deletedAt: Date.now() }
    );
    const deletedGigId = await seedGig(t, deletedId);
    await expect(
      asUser(t, clientId).mutation(api.projects.createDirectOrder, {
        freelancerId: deletedId,
        gigId: deletedGigId,
        title: "Deleted freelancer order",
        description: "A deleted freelancer must not be hired.",
      })
    ).rejects.toThrow(/no longer available/i);
  });
});

describe("declineOrder", () => {
  it("lets only the freelancer decline a funded active order and refunds once", async () => {
    const t = startT();
    const clientId = await seedClient(t, "decline-client@college.edu");
    const freelancerId = await seedFreelancer(
      t,
      "decline-freelancer@college.edu"
    );
    const strangerId = await seedUser(t, "decline-stranger@college.edu");
    const projectId = await t.run((ctx) =>
      ctx.db.insert("projectRequests", {
        clientId,
        title: "Build a landing page",
        description: "A long enough description for the decline test",
        category: "dev",
        deadline: Date.now() + 7 * 24 * 60 * 60 * 1000,
        skills: [],
        status: "open",
        proposalCount: 1,
      })
    );
    const orderId = await seedOrder(t, clientId, freelancerId, {
      projectId,
      status: "active",
    });
    await seedPayment(t, orderId, "funded");

    await expect(
      asUser(t, clientId).mutation(api.projects.declineOrder, { orderId })
    ).rejects.toThrow(/unauthorized/i);
    await expect(
      asUser(t, strangerId).mutation(api.projects.declineOrder, { orderId })
    ).rejects.toThrow(/unauthorized/i);
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("active");

    await asUser(t, freelancerId).mutation(api.projects.declineOrder, { orderId });

    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("cancelled");
    expect((await t.run((ctx) => ctx.db.get(projectId)))!.status).toBe("cancelled");
    expect(await refundJobsFor(t, orderId)).toHaveLength(1);

    const notes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", clientId))
        .collect()
    );
    expect(notes.some((note) => note.type === "order_cancelled")).toBe(true);

    // A second decline cannot start another refund.
    await expect(
      asUser(t, freelancerId).mutation(api.projects.declineOrder, { orderId })
    ).rejects.toThrow();
    expect(await refundJobsFor(t, orderId)).toHaveLength(1);
  });

  it("refuses to decline without a funded payment", async () => {
    const t = startT();
    const clientId = await seedClient(t, "unfunded-client@college.edu");
    const freelancerId = await seedFreelancer(
      t,
      "unfunded-freelancer@college.edu"
    );
    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "active",
    });
    await seedPayment(t, orderId, "pending");

    await expect(
      asUser(t, freelancerId).mutation(api.projects.declineOrder, { orderId })
    ).rejects.toThrow(/funded payment/i);
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("active");
    expect(await refundJobsFor(t, orderId)).toHaveLength(0);
  });

  it("refuses to decline after a delivery and never starts a refund", async () => {
    const t = startT();
    const clientId = await seedClient(t, "delivered-client@college.edu");
    const freelancerId = await seedFreelancer(
      t,
      "delivered-freelancer@college.edu"
    );

    const submittedId = await seedOrder(t, clientId, freelancerId, {
      status: "submitted",
      submittedAt: Date.now(),
    });
    await seedPayment(t, submittedId, "funded");
    await expect(
      asUser(t, freelancerId).mutation(api.projects.declineOrder, {
        orderId: submittedId,
      })
    ).rejects.toThrow();
    expect((await t.run((ctx) => ctx.db.get(submittedId)))!.status).toBe(
      "submitted"
    );
    expect(await refundJobsFor(t, submittedId)).toHaveLength(0);

    // Legacy active row that already carries a delivery is refused too.
    const legacyDeliveredId = await seedOrder(t, clientId, freelancerId, {
      status: "active",
      deliveredAt: Date.now(),
    });
    await seedPayment(t, legacyDeliveredId, "funded");
    await expect(
      asUser(t, freelancerId).mutation(api.projects.declineOrder, {
        orderId: legacyDeliveredId,
      })
    ).rejects.toThrow(/deliver/i);
    expect((await t.run((ctx) => ctx.db.get(legacyDeliveredId)))!.status).toBe(
      "active"
    );
    expect(await refundJobsFor(t, legacyDeliveredId)).toHaveLength(0);
  });
});
