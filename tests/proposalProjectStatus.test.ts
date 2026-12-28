import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * Once a project leaves `open` (another proposal was accepted, the client
 * cancelled it, it is in progress or completed), no new proposal may be sent
 * and no existing proposal may be accepted.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

afterEach(() => {
  vi.restoreAllMocks();
});

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function seedProfiles(t: Harness) {
  const clientId = await seedUser(t, "open-client@college.edu");
  const freelancerId = await seedUser(t, "open-freelancer@college.edu");
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId: clientId,
      userType: "client",
      firstName: "Client",
      lastName: "Tester",
      isVerified: false,
      totalReviews: 0,
      emailVerified: true,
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
      isPayoutReady: true,
      razorpayAccountId: "acc_open_test",
      payoutOnboardingStatus: "activated",
    })
  );
  return { clientId, freelancerId };
}

async function seedProject(
  t: Harness,
  clientId: any,
  status: "open" | "in_progress" | "completed" | "cancelled" | "disputed"
) {
  return await t.run((ctx) =>
    ctx.db.insert("projectRequests", {
      clientId,
      title: "Build a landing page",
      description: "A long enough description for the proposal tests",
      category: "dev",
      deadline: Date.now() + 7 * 24 * 60 * 60 * 1000,
      skills: [],
      status,
      proposalCount: 0,
    })
  );
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|proposal-session` });
}

describe("proposal actions require an open project", () => {
  it("rejects sending a proposal to a project that is not open", async () => {
    const t = convexTest(schema, modules);
    const { clientId, freelancerId } = await seedProfiles(t);
    const projectId = await seedProject(t, clientId, "in_progress");

    await expect(
      asUser(t, freelancerId).mutation(api.projectRequests.createProposal, {
        projectId,
        coverLetter:
          "I can build this landing page for your startup with a clean, fast design.",
        proposedPrice: 800,
        deliveryTime: 4,
      })
    ).rejects.toThrow(/not open/i);

    expect(await t.run((ctx) => ctx.db.query("proposals").collect())).toHaveLength(0);
    expect((await t.run((ctx) => ctx.db.get(projectId)))!.proposalCount).toBe(0);
  });

  it("rejects accepting a proposal on a project that is no longer open", async () => {
    const t = convexTest(schema, modules);
    const { clientId, freelancerId } = await seedProfiles(t);
    const projectId = await seedProject(t, clientId, "completed");
    const proposalId = await t.run((ctx) =>
      ctx.db.insert("proposals", {
        projectId,
        freelancerId,
        coverLetter: "I can build this landing page for you.",
        proposedPrice: 800,
        deliveryTime: 4,
        status: "pending",
      })
    );

    await expect(
      asUser(t, clientId).mutation(api.proposals.acceptProposal, { proposalId })
    ).rejects.toThrow(/not open/i);

    expect((await t.run((ctx) => ctx.db.get(proposalId)))!.status).toBe("pending");
    expect(await t.run((ctx) => ctx.db.query("orders").collect())).toHaveLength(0);
  });
});
