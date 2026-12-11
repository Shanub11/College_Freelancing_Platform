import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * `projects.requestRevision` and `projects.extendDeadline` are called from the
 * order card's OrderActionButtons by the client. These tests pin the ownership
 * rules and the state transitions behind those buttons.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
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
      title: "Landing page",
      description: "Build a landing page",
      price: 1000,
      deliveryTime: 3,
      status: "active",
      deadline: Date.now() + 3 * 24 * 60 * 60 * 1000,
      ...overrides,
    })
  );
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|test-session` });
}

describe("order revision and deadline actions", () => {
  it("only lets the order's client request a revision, and moves the order into revision", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "rev-client@college.edu");
    const freelancerId = await seedUser(t, "rev-freelancer@college.edu");
    const strangerId = await seedUser(t, "rev-stranger@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "submitted",
    });

    await expect(
      asUser(t, strangerId).mutation(api.projects.requestRevision, {
        orderId,
        notes: "Not my order, should be rejected.",
      })
    ).rejects.toThrow(/unauthorized/i);

    await expect(
      asUser(t, freelancerId).mutation(api.projects.requestRevision, {
        orderId,
        notes: "The freelancer cannot request a revision from themselves.",
      })
    ).rejects.toThrow(/unauthorized/i);

    const before = await t.run((ctx) => ctx.db.get(orderId));
    expect(before!.status).toBe("submitted");

    const startedAt = Date.now();
    await asUser(t, clientId).mutation(api.projects.requestRevision, {
      orderId,
      notes: "Please add the pricing section we discussed.",
    });

    const after = await t.run((ctx) => ctx.db.get(orderId));
    expect(after!.status).toBe("revision_requested");
    expect(after!.revisionNotes).toMatch(/pricing section/);
    expect(after!.revisionCount).toBe(1);
    expect(after!.deadline).toBeGreaterThanOrEqual(startedAt + 2 * 24 * 60 * 60 * 1000);

    const notifications = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", freelancerId))
        .collect()
    );
    expect(
      notifications.some((notification) => notification.type === "revision_requested")
    ).toBe(true);
  });

  it("only lets the client extend a live order's deadline", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "ext-client@college.edu");
    const freelancerId = await seedUser(t, "ext-freelancer@college.edu");
    const strangerId = await seedUser(t, "ext-stranger@college.edu");
    const deadline = Date.now() + 24 * 60 * 60 * 1000;
    const orderId = await seedOrder(t, clientId, freelancerId, { deadline });

    await expect(
      asUser(t, strangerId).mutation(api.projects.extendDeadline, {
        orderId,
        days: 2,
      })
    ).rejects.toThrow(/unauthorized/i);

    await expect(
      asUser(t, freelancerId).mutation(api.projects.extendDeadline, {
        orderId,
        days: 2,
      })
    ).rejects.toThrow(/unauthorized/i);

    await expect(
      asUser(t, clientId).mutation(api.projects.extendDeadline, {
        orderId,
        days: 0,
      })
    ).rejects.toThrow(/1 to 30 days/i);

    await asUser(t, clientId).mutation(api.projects.extendDeadline, {
      orderId,
      days: 2,
    });

    const extended = await t.run((ctx) => ctx.db.get(orderId));
    expect(extended!.deadline).toBe(deadline + 2 * 24 * 60 * 60 * 1000);
    // Extending is not a lifecycle change.
    expect(extended!.status).toBe("active");

    // Finalised work cannot be extended.
    const completedId = await seedOrder(t, clientId, freelancerId, {
      status: "completed",
    });
    await expect(
      asUser(t, clientId).mutation(api.projects.extendDeadline, {
        orderId: completedId,
        days: 1,
      })
    ).rejects.toThrow(/in-progress or revision-requested/i);
  });

  it("refuses to release escrow before work has been delivered", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "approve-client@college.edu");
    const freelancerId = await seedUser(t, "approve-freelancer@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId, { status: "active" });

    await expect(
      asUser(t, clientId).mutation(api.projects.completeOrderAndReleaseFunds, {
        orderId,
      })
    ).rejects.toThrow(/delivered order/i);

    // The order must not be marked completed by the failed approval.
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("active");
  });

  it("does not let the client refund a delivered or disputed order as 'late'", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "late-client@college.edu");
    const freelancerId = await seedUser(t, "late-freelancer@college.edu");
    const overdue = Date.now() - 2 * 24 * 60 * 60 * 1000;
    const submittedId = await seedOrder(t, clientId, freelancerId, {
      status: "submitted",
      deadline: overdue,
    });
    const disputedId = await seedOrder(t, clientId, freelancerId, {
      status: "disputed",
      deadline: overdue,
    });

    await expect(
      asUser(t, clientId).mutation(api.projects.cancelLateOrder, {
        orderId: submittedId,
      })
    ).rejects.toThrow(/in-progress order/i);
    await expect(
      asUser(t, clientId).mutation(api.projects.cancelLateOrder, {
        orderId: disputedId,
      })
    ).rejects.toThrow(/in-progress order/i);

    expect((await t.run((ctx) => ctx.db.get(submittedId)))!.status).toBe("submitted");
    expect((await t.run((ctx) => ctx.db.get(disputedId)))!.status).toBe("disputed");
  });
});
