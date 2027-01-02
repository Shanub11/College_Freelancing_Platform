import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * Public queries must never return the whole `profiles` document. The
 * allow-list in `convex/lib/publicProfile.ts` keeps names and marketplace
 * fields only; bank details, Razorpay ids, college email, student ID and
 * admin/moderation flags stay private.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

const SENSITIVE_FIELDS = [
  "bankAccountHolderName",
  "bankIfsc",
  "bankAccountLast4",
  "bankDetailsUpdatedAt",
  "collegeEmail",
  "studentId",
  "paypalMerchantId",
  "razorpayAccountId",
  "razorpayStakeholderId",
  "razorpayProductId",
  "payoutOnboardingStatus",
  "isAdmin",
  "isSuspended",
  "deletedAt",
  "emailVerified",
];

function expectNoSensitiveFields(profile: unknown, label: string) {
  expect(profile, label).toBeTruthy();
  const record = profile as Record<string, unknown>;
  for (const field of SENSITIVE_FIELDS) {
    expect(record, `${label} leaked ${field}`).not.toHaveProperty(field);
  }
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
      firstName: "Free",
      lastName: "Lancer",
      isVerified: true,
      totalReviews: 0,
      // Private fields that must never leave the server.
      collegeEmail: "private@college.edu",
      studentId: undefined,
      bankAccountHolderName: "Private Holder",
      bankIfsc: "SBIN0001234",
      bankAccountLast4: "1234",
      bankDetailsUpdatedAt: Date.now(),
      paypalMerchantId: "paypal-secret",
      razorpayAccountId: "acc_secret",
      razorpayStakeholderId: "sth_secret",
      razorpayProductId: "prod_secret",
      payoutOnboardingStatus: "activated",
      isAdmin: false,
      isSuspended: false,
      emailVerified: true,
      ...overrides,
    })
  );
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|public-profile-session` });
}

describe("gig queries return a public freelancer profile only", () => {
  it("hides sensitive profile fields from an anonymous getGigs caller", async () => {
    const t = convexTest(schema, modules);
    const freelancerId = await seedUser(t, "gig-freelancer@college.edu");
    await seedProfile(t, freelancerId);

    await t.run((ctx) =>
      ctx.db.insert("gigs", {
        freelancerId,
        title: "Landing page design service",
        description: "A complete landing page design service for startups.",
        category: "Design",
        tags: ["figma"],
        basePrice: 1000,
        deliveryTime: 3,
        images: [],
        isActive: true,
        totalOrders: 0,
      })
    );

    const gigs = await t.query(api.gigs.getGigs, {
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(gigs.page).toHaveLength(1);
    expect(gigs.page[0].freelancer?.firstName).toBe("Free");
    expectNoSensitiveFields(gigs.page[0].freelancer, "getGigs.freelancer");
  });

  it("hides sensitive profile fields from an anonymous getGig caller", async () => {
    const t = convexTest(schema, modules);
    const freelancerId = await seedUser(t, "gig-one-freelancer@college.edu");
    await seedProfile(t, freelancerId);

    const gigId = await t.run((ctx) =>
      ctx.db.insert("gigs", {
        freelancerId,
        title: "Logo design service",
        description: "A complete logo design service for new founders.",
        category: "Design",
        tags: ["logo"],
        basePrice: 500,
        deliveryTime: 2,
        images: [],
        isActive: true,
        totalOrders: 0,
      })
    );

    const gig = await t.query(api.gigs.getGig, { gigId });
    expect(gig).not.toBeNull();
    expect(gig!.freelancer?.firstName).toBe("Free");
    expectNoSensitiveFields(gig!.freelancer, "getGig.freelancer");
  });
});

describe("project queries hide sensitive profile fields from other users", () => {
  it("getProjectById gives a stranger only the client's public profile", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "proj-client@college.edu");
    const strangerId = await seedUser(t, "proj-stranger@college.edu");
    await seedProfile(t, clientId, { userType: "client" });

    const projectId = await t.run((ctx) =>
      ctx.db.insert("projectRequests", {
        clientId,
        title: "Build a startup website",
        description: "A full marketing website for a student startup.",
        category: "Web Development",
        deadline: Date.now() + 86_400_000,
        skills: ["react"],
        status: "open",
        proposalCount: 0,
      })
    );

    const project = await asUser(t, strangerId).query(
      api.projects.getProjectById,
      { projectId }
    );
    expect(project).not.toBeNull();
    expect(project!.client?.firstName).toBe("Free");
    expectNoSensitiveFields(project!.client, "getProjectById.client");
  });

  it("getMyClientOrders gives the client a public freelancer profile only", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "orders-client@college.edu");
    const freelancerId = await seedUser(t, "orders-freelancer@college.edu");
    await seedProfile(t, clientId, { userType: "client" });
    await seedProfile(t, freelancerId);

    await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId,
        freelancerId,
        title: "Landing page",
        description: "Build a landing page",
        price: 1000,
        deliveryTime: 3,
        status: "active",
      })
    );

    const result = await asUser(t, clientId).query(
      api.projects.getMyClientOrders,
      { paginationOpts: { numItems: 10, cursor: null } }
    );
    expect(result.page).toHaveLength(1);
    expect((result.page[0] as any).freelancer?.firstName).toBe("Free");
    expectNoSensitiveFields(
      (result.page[0] as any).freelancer,
      "getMyClientOrders.freelancer"
    );
  });

  it("getMyFreelancerOrders gives the freelancer a public client profile only", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "f-orders-client@college.edu");
    const freelancerId = await seedUser(t, "f-orders-freelancer@college.edu");
    await seedProfile(t, clientId, { userType: "client" });
    await seedProfile(t, freelancerId);

    await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId,
        freelancerId,
        title: "Landing page",
        description: "Build a landing page",
        price: 1000,
        deliveryTime: 3,
        status: "active",
      })
    );

    const result = await asUser(t, freelancerId).query(
      api.projects.getMyFreelancerOrders,
      { paginationOpts: { numItems: 10, cursor: null } }
    );
    expect(result.page).toHaveLength(1);
    expect((result.page[0] as any).client?.firstName).toBe("Free");
    expectNoSensitiveFields(
      (result.page[0] as any).client,
      "getMyFreelancerOrders.client"
    );
  });

  it("recommended freelancers and the slug profile expose public fields only", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "rec-client@college.edu");
    const freelancerId = await seedUser(t, "rec-freelancer@college.edu");
    await seedProfile(t, clientId, { userType: "client" });
    await seedProfile(t, freelancerId, {
      skills: ["react"],
      isPublicProfile: true,
      publicSlug: "free-lancer-abc123",
    });

    const projectId = await t.run((ctx) =>
      ctx.db.insert("projectRequests", {
        clientId,
        title: "React dashboard build",
        description: "A dashboard for tracking student projects and mentors.",
        category: "Web Development",
        deadline: Date.now() + 86_400_000,
        skills: [],
        status: "open",
        proposalCount: 0,
      })
    );

    const recommendations = await asUser(t, clientId).query(
      api.recommendations.getRecommendedFreelancers,
      { projectId }
    );
    expect(recommendations.length).toBeGreaterThan(0);
    expectNoSensitiveFields(recommendations[0], "getRecommendedFreelancers");

    const bySlug = await t.query(api.progression.getPublicProfileBySlug, {
      slug: "free-lancer-abc123",
    });
    expect(bySlug).not.toBeNull();
    expectNoSensitiveFields(bySlug!.profile, "getPublicProfileBySlug.profile");
  });
});
