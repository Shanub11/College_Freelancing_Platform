import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";

/**
 * Payout onboarding: hiring is blocked with an explicit error until Razorpay
 * activates the freelancer's Route account, a payout-ready freelancer can be
 * hired, and onboarding state can only be written from the caller's own
 * server-verified identity.
 */

const modules = import.meta.glob("../convex/**/*.ts");
const originalBrevoKey = process.env.BREVO_API_KEY;

beforeEach(() => delete process.env.BREVO_API_KEY);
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

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function seedProfile(
  t: Harness,
  userId: any,
  userType: "client" | "freelancer",
  payout: { isPayoutReady?: boolean; razorpayAccountId?: string } = {}
) {
  return await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType,
      firstName: "Test",
      lastName: userType === "client" ? "Client" : "Freelancer",
      isVerified: false,
      totalReviews: 0,
      ...payout,
    })
  );
}

async function seedGig(t: Harness, freelancerId: any) {
  return await t.run((ctx) =>
    ctx.db.insert("gigs", {
      freelancerId,
      title: "Landing page",
      description: "A landing page build",
      category: "dev",
      tags: [],
      basePrice: 1000,
      deliveryTime: 3,
      images: [],
      isActive: true,
      totalOrders: 0,
    })
  );
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|test-session` });
}

describe("payout onboarding gates hiring", () => {
  it("blocks a direct hire with an explicit reason until payouts are active", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "hire-client@college.edu");
    const freelancerId = await seedUser(t, "unready-freelancer@college.edu");
    await seedProfile(t, clientId, "client");
    await seedProfile(t, freelancerId, "freelancer", { isPayoutReady: false });
    const gigId = await seedGig(t, freelancerId);

    await expect(
      asUser(t, clientId).mutation(api.projects.createDirectOrder, {
        freelancerId,
        gigId,
        title: "Landing page",
        description: "Please build the page",
        price: 1000,
        deliveryTime: 3,
      })
    ).rejects.toThrow(/completing Razorpay payout verification/i);
  });

  it("allows hiring once the freelancer is payout-ready", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "ready-client@college.edu");
    const freelancerId = await seedUser(t, "ready-freelancer@college.edu");
    await seedProfile(t, clientId, "client");
    await seedProfile(t, freelancerId, "freelancer", {
      isPayoutReady: true,
      razorpayAccountId: "acc_test_ready",
    });
    const gigId = await seedGig(t, freelancerId);

    const orderId = await asUser(t, clientId).mutation(api.projects.createDirectOrder, {
      freelancerId,
      gigId,
      title: "Landing page",
      description: "Please build the page",
      price: 1000,
      deliveryTime: 3,
    });

    const order = await t.run((ctx) => ctx.db.get(orderId));
    expect(order!.status).toBe("pending_payment");
    expect(order!.clientId).toBe(clientId);
    expect(order!.freelancerId).toBe(freelancerId);
    await drain(t);
  });

  it("blocks accepting a proposal for an unready freelancer and allows it when ready", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "proposal-client@college.edu");
    const freelancerId = await seedUser(t, "proposal-freelancer@college.edu");
    await seedProfile(t, clientId, "client");
    const freelancerProfileId = await seedProfile(t, freelancerId, "freelancer", {
      isPayoutReady: false,
    });
    const projectId = await t.run((ctx) =>
      ctx.db.insert("projectRequests", {
        clientId,
        title: "Build a dashboard",
        description: "A long enough project description for the test",
        category: "dev",
        deadline: Date.now() + 7 * 24 * 60 * 60 * 1000,
        skills: [],
        status: "open",
        proposalCount: 0,
      })
    );
    const proposalId = await t.run((ctx) =>
      ctx.db.insert("proposals", {
        projectId,
        freelancerId,
        coverLetter: "I can build this dashboard for you.",
        proposedPrice: 800,
        deliveryTime: 4,
        status: "pending",
      })
    );

    await expect(
      asUser(t, clientId).mutation(api.proposals.acceptProposal, { proposalId })
    ).rejects.toThrow(/completing Razorpay payout verification/i);

    await t.run((ctx) =>
      ctx.db.patch(freelancerProfileId, {
        isPayoutReady: true,
        razorpayAccountId: "acc_test_proposal",
        payoutOnboardingStatus: "activated",
      })
    );

    await asUser(t, clientId).mutation(api.proposals.acceptProposal, { proposalId });
    const proposal = await t.run((ctx) => ctx.db.get(proposalId));
    expect(proposal!.status).toBe("payment_pending");
    await drain(t);
  });

  it("derives the onboarding identity from auth and exposes no client write path", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "identity-client@college.edu");
    const freelancerId = await seedUser(t, "identity-freelancer@college.edu");
    await seedProfile(t, clientId, "client");
    await seedProfile(t, freelancerId, "freelancer", { isPayoutReady: false });

    // No session: rejected before anything is read or written.
    await expect(
      t.action(api.paymentActions.refreshPayoutStatus, {})
    ).rejects.toThrow(/not authenticated/i);

    // A signed-in client cannot refresh or configure a freelancer's payouts.
    await expect(
      asUser(t, clientId).action(api.paymentActions.refreshPayoutStatus, {})
    ).rejects.toThrow(/only freelancers/i);

    await expect(
      asUser(t, clientId).action(
        api.paymentActions.saveBankDetailsAndStartRouteOnboarding,
        {
          accountHolderName: "Test Client",
          ifsc: "SBIN0001234",
          accountNumber: "12345678901",
          stakeholderPhone: "9876543210",
          stakeholderPan: "ABCDE1234F",
        }
      )
    ).rejects.toThrow(/only freelancers/i);

    // The status writer is internal-only (not re-exported as a public function),
    // so there is no client path that accepts a status flag.

    // A freelancer with no linked account is told to start onboarding, not
    // given a silent failure or a generic Razorpay error.
    await expect(
      asUser(t, freelancerId).action(api.paymentActions.refreshPayoutStatus, {})
    ).rejects.toThrow(/start payout onboarding/i);
  });

  it("stores only the server-fetched status, flipping hiring eligibility", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "refresh-client@college.edu");
    const freelancerId = await seedUser(t, "refresh-freelancer@college.edu");
    await seedProfile(t, clientId, "client");
    const profileId = await seedProfile(t, freelancerId, "freelancer", {
      isPayoutReady: false,
    });
    const gigId = await seedGig(t, freelancerId);

    await t.mutation(internal.payments.setFreelancerPayoutStatus, {
      userId: freelancerId,
      status: "activated",
    });

    const profile = await t.run((ctx) => ctx.db.get(profileId));
    expect(profile!.isPayoutReady).toBe(true);
    expect(profile!.payoutOnboardingStatus).toBe("activated");

    // The same client who was blocked a moment ago can now hire.
    const orderId = await asUser(t, clientId).mutation(api.projects.createDirectOrder, {
      freelancerId,
      gigId,
      title: "Landing page",
      description: "Please build the page",
      price: 1000,
      deliveryTime: 3,
    });
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("pending_payment");
    await drain(t);
  });
});
