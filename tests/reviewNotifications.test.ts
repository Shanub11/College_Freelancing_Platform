import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * P1 #8: reviews. Double-blind means the first review hides until the second
 * lands; at that point BOTH parties must receive the review they were given,
 * each exactly once, and nobody is told about their own submission.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

async function drainScheduled(t: Harness) {
  for (let round = 0; round < 3; round++) {
    await new Promise((resolve) => setTimeout(resolve, 30));
    await t.finishInProgressScheduledFunctions();
  }
}

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function seedProfile(t: Harness, userId: any, firstName: string) {
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId,
      userType: "freelancer",
      firstName,
      lastName: "Tester",
      isVerified: true,
      totalReviews: 0,
    })
  );
}

async function seedCompletedOrder(t: Harness, clientId: any, freelancerId: any) {
  return await t.run((ctx) =>
    ctx.db.insert("orders", {
      clientId,
      freelancerId,
      title: "Portfolio site",
      description: "Build a portfolio site",
      price: 1000,
      deliveryTime: 3,
      status: "completed",
    })
  );
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|test-session` });
}

async function notificationsFor(t: Harness, userId: any) {
  return await t.run((ctx) =>
    ctx.db
      .query("notifications")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
  );
}

describe("review reveal notifications", () => {
  it("reveals each received review to both parties only after both submit", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "review-client@college.edu");
    const freelancerId = await seedUser(t, "review-freelancer@college.edu");
    await seedProfile(t, clientId, "Client");
    await seedProfile(t, freelancerId, "Freelancer");
    const orderId = await seedCompletedOrder(t, clientId, freelancerId);

    await asUser(t, clientId).mutation(api.reviews.submitReview, {
      orderId,
      rating: 5,
      comment: "Excellent work, delivered early.",
    });

    // Still double-blind: no reveal notification yet.
    expect(await notificationsFor(t, clientId)).toHaveLength(0);
    expect(await notificationsFor(t, freelancerId)).toHaveLength(0);

    await asUser(t, freelancerId).mutation(api.reviews.submitReview, {
      orderId,
      rating: 4,
      comment: "Clear brief and quick feedback.",
    });

    const clientRows = await notificationsFor(t, clientId);
    const freelancerRows = await notificationsFor(t, freelancerId);

    expect(clientRows.filter((row) => row.type === "review_received")).toHaveLength(1);
    expect(freelancerRows.filter((row) => row.type === "review_received")).toHaveLength(1);

    // Each message describes the review THAT person received, not their own.
    expect(clientRows[0].message).toMatch(/4\/5 review from the freelancer/);
    expect(freelancerRows[0].message).toMatch(/5\/5 review from the client/);
    expect(clientRows[0].link).toBe("/dashboard?tab=profile");
    expect(freelancerRows[0].link).toBe("/dashboard?tab=profile");

    const reviews = await t.run((ctx) =>
      ctx.db
        .query("reviews")
        .withIndex("by_order", (q) => q.eq("orderId", orderId))
        .collect()
    );
    expect(reviews).toHaveLength(2);
    expect(reviews.every((review) => review.isPublic)).toBe(true);

    await drainScheduled(t);
  });

  it("rejects outsiders and duplicate submissions without extra notifications", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "dup-client@college.edu");
    const freelancerId = await seedUser(t, "dup-freelancer@college.edu");
    const strangerId = await seedUser(t, "dup-stranger@college.edu");
    await seedProfile(t, clientId, "Client");
    await seedProfile(t, freelancerId, "Freelancer");
    const orderId = await seedCompletedOrder(t, clientId, freelancerId);

    await asUser(t, clientId).mutation(api.reviews.submitReview, {
      orderId,
      rating: 5,
      comment: "Great collaboration on this project.",
    });

    await expect(
      asUser(t, strangerId).mutation(api.reviews.submitReview, {
        orderId,
        rating: 1,
        comment: "Not my order at all, should fail.",
      })
    ).rejects.toThrow(/not part of this order/i);

    expect(await notificationsFor(t, freelancerId)).toHaveLength(0);

    await asUser(t, freelancerId).mutation(api.reviews.submitReview, {
      orderId,
      rating: 3,
      comment: "The brief could have been clearer.",
    });

    const before = await notificationsFor(t, clientId);
    expect(before).toHaveLength(1);

    await expect(
      asUser(t, freelancerId).mutation(api.reviews.submitReview, {
        orderId,
        rating: 1,
        comment: "Attempting to review twice should fail.",
      })
    ).rejects.toThrow(/already submitted a review/i);

    expect(await notificationsFor(t, clientId)).toHaveLength(1);
    expect(await notificationsFor(t, freelancerId)).toHaveLength(1);

    await drainScheduled(t);
  });
});
