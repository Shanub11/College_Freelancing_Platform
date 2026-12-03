import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * The freelancer dashboard's "Success / On-time delivery" metric and Activity
 * Map are server-derived (no hardcoded values): `onTimeRate` from completed
 * orders and `activityMap` from the freelancer's own activity rows. These tests
 * pin the edge cases and the per-user scoping/allow-list.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

async function seedFreelancer(t: Harness, email: string) {
  const userId = await t.run((ctx) => ctx.db.insert("users", { email }));
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType: "freelancer",
      firstName: "Free",
      lastName: "Lancer",
      // Private fields that must never appear on the public profile payload.
      collegeEmail: "college-private@college.edu",
      bankIfsc: "SBIN0001234",
      bankAccountLast4: "1234",
      razorpayAccountId: "acc_secret",
      isVerified: true,
      totalReviews: 0,
    })
  );
  return userId;
}

async function seedOrder(
  t: Harness,
  freelancerId: any,
  status: string,
  timing?: { deadline?: number; submittedAt?: number }
) {
  const clientId = await t.run((ctx) =>
    ctx.db.insert("users", { email: `client-${Math.random()}@college.edu` })
  );
  return await t.run((ctx) =>
    ctx.db.insert("orders", {
      clientId,
      freelancerId,
      title: "Order",
      description: "Description",
      price: 1000,
      deliveryTime: 3,
      status: status as any,
      ...(timing?.deadline ? { deadline: timing.deadline } : {}),
      ...(timing?.submittedAt ? { submittedAt: timing.submittedAt } : {}),
    })
  );
}

async function seedActivity(t: Harness, userId: any, timestamp: number) {
  await t.run((ctx) =>
    ctx.db.insert("activityLogs", {
      action: "Dispute Opened",
      details: "Test activity",
      userId,
      timestamp,
    })
  );
}

describe("freelancer public metrics", () => {
  it("reports no success metric when there are no completed orders", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedFreelancer(t, "zero@college.edu");

    const data = await t.query(api.projects.getFreelancerPublicProfile, { userId });
    expect(data).not.toBeNull();
    expect(data!.onTimeRate).toBeUndefined();
    expect(data!.completedProjects).toHaveLength(0);
    expect(data!.activityMap).toEqual({});
  });

  it("returns 100% when every completed order was on time", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedFreelancer(t, "all-success@college.edu");
    const now = Date.now();

    await seedOrder(t, userId, "completed", { deadline: now, submittedAt: now - 1000 });
    await seedOrder(t, userId, "completed"); // no deadline: counts as on time

    const data = await t.query(api.projects.getFreelancerPublicProfile, { userId });
    expect(data!.onTimeRate).toBe(100);
  });

  it("rounds mixed outcomes and ignores cancelled-only history", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedFreelancer(t, "mixed@college.edu");
    const now = Date.now();

    await seedOrder(t, userId, "completed", { deadline: now, submittedAt: now - 1000 });
    await seedOrder(t, userId, "completed", { deadline: now, submittedAt: now - 1000 });
    await seedOrder(t, userId, "completed", { deadline: now - 5000, submittedAt: now });

    const mixed = await t.query(api.projects.getFreelancerPublicProfile, { userId });
    // 2 of 3 on time.
    expect(mixed!.onTimeRate).toBe(67);

    const cancelledOnlyId = await seedFreelancer(t, "cancelled@college.edu");
    await seedOrder(t, cancelledOnlyId, "cancelled", { deadline: now, submittedAt: now });
    const cancelled = await t.query(api.projects.getFreelancerPublicProfile, {
      userId: cancelledOnlyId,
    });
    // No division by zero and no fabricated 0%/100%.
    expect(cancelled!.onTimeRate).toBeUndefined();
    expect(Number.isNaN(cancelled!.onTimeRate as any)).toBe(false);
  });

  it("scopes metrics to the requested freelancer and never leaks private fields", async () => {
    const t = convexTest(schema, modules);
    const first = await seedFreelancer(t, "first@college.edu");
    const second = await seedFreelancer(t, "second@college.edu");
    const now = Date.now();

    await seedOrder(t, first, "completed", { deadline: now, submittedAt: now - 1000 });
    await seedOrder(t, first, "completed", { deadline: now - 5000, submittedAt: now });
    await seedOrder(t, second, "completed", { deadline: now, submittedAt: now - 1000 });

    await seedActivity(t, first, now);
    await seedActivity(t, first, now);
    await seedActivity(t, second, now);

    const firstData = await t.query(api.projects.getFreelancerPublicProfile, {
      userId: first,
    });
    expect(firstData!.completedProjects).toHaveLength(2);
    expect(firstData!.onTimeRate).toBe(50);

    const day = new Date(now).toISOString().split("T")[0];
    expect(firstData!.activityMap[day]).toBe(2);

    const secondData = await t.query(api.projects.getFreelancerPublicProfile, {
      userId: second,
    });
    expect(secondData!.completedProjects).toHaveLength(1);
    expect(secondData!.onTimeRate).toBe(100);
    expect(secondData!.activityMap[day]).toBe(1);

    // Allow-list only: financial and verification data stays private.
    const profile = firstData!.profile as Record<string, unknown>;
    expect(profile).not.toHaveProperty("collegeEmail");
    expect(profile).not.toHaveProperty("bankIfsc");
    expect(profile).not.toHaveProperty("bankAccountLast4");
    expect(profile).not.toHaveProperty("razorpayAccountId");
    expect(profile).not.toHaveProperty("studentId");
  });
});
