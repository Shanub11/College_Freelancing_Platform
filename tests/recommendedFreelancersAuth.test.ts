import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * `recommendations.getRecommendedFreelancers` must only answer the client who
 * owns the project. Every other caller gets an empty list.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function seedProject(
  t: Harness,
  clientId: any,
  overrides: Record<string, unknown> = {}
) {
  return await t.run((ctx) =>
    ctx.db.insert("projectRequests", {
      clientId,
      title: "React dashboard build",
      description: "A dashboard for tracking student projects and mentors.",
      category: "Web Development",
      deadline: Date.now() + 86_400_000,
      skills: [],
      status: "open",
      proposalCount: 0,
      ...overrides,
    })
  );
}

async function seedScenario(t: Harness) {
  const clientId = await seedUser(t, "rec-auth-client@college.edu");
  const otherClientId = await seedUser(t, "rec-auth-other@college.edu");
  const freelancerId = await seedUser(t, "rec-auth-freelancer@college.edu");

  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId: clientId,
      userType: "client",
      firstName: "Owner",
      lastName: "Client",
      isVerified: true,
      totalReviews: 0,
    })
  );
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId: otherClientId,
      userType: "client",
      firstName: "Other",
      lastName: "Client",
      isVerified: true,
      totalReviews: 0,
    })
  );
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId: freelancerId,
      userType: "freelancer",
      firstName: "Free",
      lastName: "Lancer",
      isVerified: true,
      totalReviews: 0,
      skills: [],
    })
  );

  const projectId = await seedProject(t, clientId);
  return { clientId, otherClientId, freelancerId, projectId };
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|recommendation-auth-session` });
}

describe("recommendations.getRecommendedFreelancers access control", () => {
  it("returns an empty list to an anonymous caller", async () => {
    const t = convexTest(schema, modules);
    const { projectId } = await seedScenario(t);

    const result = await t.query(api.recommendations.getRecommendedFreelancers, {
      projectId,
    });
    expect(result).toEqual([]);
  });

  it("returns an empty list to a signed-in user who does not own the project", async () => {
    const t = convexTest(schema, modules);
    const { otherClientId, projectId } = await seedScenario(t);

    const result = await asUser(t, otherClientId).query(
      api.recommendations.getRecommendedFreelancers,
      { projectId }
    );
    expect(result).toEqual([]);
  });

  it("returns an empty list to the recommended freelancer for that project", async () => {
    const t = convexTest(schema, modules);
    const { freelancerId, projectId } = await seedScenario(t);

    const result = await asUser(t, freelancerId).query(
      api.recommendations.getRecommendedFreelancers,
      { projectId }
    );
    expect(result).toEqual([]);
  });

  it("returns recommendations to the project owner", async () => {
    const t = convexTest(schema, modules);
    const { clientId, projectId } = await seedScenario(t);

    const result = await asUser(t, clientId).query(
      api.recommendations.getRecommendedFreelancers,
      { projectId }
    );
    expect(result.length).toBeGreaterThan(0);
    expect(result[0].firstName).toBe("Free");
  });
});
