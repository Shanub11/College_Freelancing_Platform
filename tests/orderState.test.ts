import { convexTest } from "convex-test";
import { afterEach, describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";

/**
 * Piece 4: order state machine.
 *
 * Every status write goes through one table of allowed moves. These tests pin
 * the bugs the old code allowed: delivering on a disputed or unpaid order,
 * escaping a dispute with a revision request, completing without funded
 * escrow, and an old auto-complete job firing against a newer delivery.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

// Zero-delay jobs scheduled by a mutation are drained after each test so they
// do not run outside that test's transaction once it has finished.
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

const DAY = 24 * 60 * 60 * 1000;

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function seedAdmin(t: Harness, email: string) {
  const userId = await seedUser(t, email);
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

async function seedFreelancerProfile(t: Harness, freelancerId: any) {
  await t.run((ctx) =>
    ctx.db.insert("profiles", {
      userId: freelancerId,
      userType: "freelancer",
      firstName: "Free",
      lastName: "Lancer",
      isVerified: true,
      totalReviews: 0,
      isPayoutReady: true,
      razorpayAccountId: "acc_state_test",
      payoutOnboardingStatus: "activated",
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
      deadline: Date.now() + 3 * DAY,
      ...overrides,
    })
  );
}

async function seedPayment(
  t: Harness,
  orderId: any,
  status: "pending" | "funded" = "funded",
  razorpayPaymentId = "pay_state_1"
) {
  return await t.run((ctx) =>
    ctx.db.insert("payments", {
      orderId,
      razorpayOrderId: `order_${Math.random()}`,
      razorpayPaymentId: status === "funded" ? razorpayPaymentId : undefined,
      amount: 1000,
      status,
    })
  );
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|state-session` });
}

async function scheduledJobs(t: Harness) {
  return await t.run((ctx) =>
    (ctx.db as any).system.query("_scheduled_functions").collect()
  );
}

describe("order state machine — rejected moves", () => {
  it("refuses to submit work on a disputed or unpaid order", async () => {
    const t = startT();
    const clientId = await seedUser(t, "deliver-client@college.edu");
    const freelancerId = await seedUser(t, "deliver-freelancer@college.edu");

    const disputedId = await seedOrder(t, clientId, freelancerId, {
      status: "disputed",
    });
    const unpaidId = await seedOrder(t, clientId, freelancerId, {
      status: "pending_payment",
    });
    const activeId = await seedOrder(t, clientId, freelancerId, {
      status: "active",
    });

    await expect(
      asUser(t, freelancerId).mutation(api.projects.submitDelivery, {
        orderId: disputedId,
        message: "Delivering while the order is disputed.",
      })
    ).rejects.toThrow(/active or revision-requested/i);
    expect((await t.run((ctx) => ctx.db.get(disputedId)))!.status).toBe("disputed");

    await expect(
      asUser(t, freelancerId).mutation(api.projects.submitDelivery, {
        orderId: unpaidId,
        message: "Delivering before the client paid.",
      })
    ).rejects.toThrow(/active or revision-requested/i);
    expect((await t.run((ctx) => ctx.db.get(unpaidId)))!.status).toBe(
      "pending_payment"
    );

    await asUser(t, freelancerId).mutation(api.projects.submitDelivery, {
      orderId: activeId,
      message: "Here is the finished page.",
    });
    expect((await t.run((ctx) => ctx.db.get(activeId)))!.status).toBe("submitted");
  });

  it("only lets the client request a revision from submitted or legacy delivered", async () => {
    const t = startT();
    const clientId = await seedUser(t, "rev2-client@college.edu");
    const freelancerId = await seedUser(t, "rev2-freelancer@college.edu");

    const disputedId = await seedOrder(t, clientId, freelancerId, {
      status: "disputed",
    });
    const activeId = await seedOrder(t, clientId, freelancerId, {
      status: "active",
    });
    const deliveredId = await seedOrder(t, clientId, freelancerId, {
      status: "delivered",
    });

    await expect(
      asUser(t, clientId).mutation(api.projects.requestRevision, {
        orderId: disputedId,
        notes: "Trying to escape the dispute with a revision request.",
      })
    ).rejects.toThrow(/submitted/i);
    expect((await t.run((ctx) => ctx.db.get(disputedId)))!.status).toBe("disputed");

    await expect(
      asUser(t, clientId).mutation(api.projects.requestRevision, {
        orderId: activeId,
        notes: "There is nothing delivered to revise yet.",
      })
    ).rejects.toThrow(/submitted/i);
    expect((await t.run((ctx) => ctx.db.get(activeId)))!.status).toBe("active");

    await asUser(t, clientId).mutation(api.projects.requestRevision, {
      orderId: deliveredId,
      notes: "Legacy delivered orders can still be revised.",
    });
    expect((await t.run((ctx) => ctx.db.get(deliveredId)))!.status).toBe(
      "revision_requested"
    );
  });

  it("rejects manual completion without a funded payment", async () => {
    const t = startT();
    const clientId = await seedUser(t, "approve2-client@college.edu");
    const freelancerId = await seedUser(t, "approve2-freelancer@college.edu");
    await seedFreelancerProfile(t, freelancerId);

    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "submitted",
      submittedAt: Date.now(),
    });
    await seedPayment(t, orderId, "pending");

    await expect(
      asUser(t, clientId).mutation(api.projects.completeOrderAndReleaseFunds, {
        orderId,
      })
    ).rejects.toThrow(/funded payment/i);
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("submitted");
  });
});

describe("order state machine — auto-complete", () => {
  it("ignores a stale auto-complete job from an older delivery", async () => {
    const t = startT();
    const clientId = await seedUser(t, "stale-client@college.edu");
    const freelancerId = await seedUser(t, "stale-freelancer@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "active",
    });
    await seedPayment(t, orderId, "funded", "pay_stale_1");

    await asUser(t, freelancerId).mutation(api.projects.submitDelivery, {
      orderId,
      message: "First delivery.",
    });
    const first = (await t.run((ctx) => ctx.db.get(orderId)))!;
    const firstSubmittedAt = first.submittedAt!;
    const firstJobId = first.autoCompleteJobId!;
    expect(firstSubmittedAt).toBeTypeOf("number");

    await new Promise((resolve) => setTimeout(resolve, 5));

    await asUser(t, clientId).mutation(api.projects.requestRevision, {
      orderId,
      notes: "Please change the hero section.",
    });
    await asUser(t, freelancerId).mutation(api.projects.submitDelivery, {
      orderId,
      message: "Second delivery.",
    });
    const second = (await t.run((ctx) => ctx.db.get(orderId)))!;
    expect(second.submittedAt).toBeGreaterThan(firstSubmittedAt);
    expect(second.autoCompleteJobId).not.toBe(firstJobId);

    // The old job was cancelled and a stale job call does nothing.
    const jobs = await scheduledJobs(t);
    const oldJob = jobs.find((job: any) => job._id === firstJobId);
    expect(oldJob?.state?.kind).toBe("canceled");

    await t.mutation(internal.projects.autoCompleteOrder, {
      orderId,
      submittedAt: firstSubmittedAt,
    });
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("submitted");

    await t.mutation(internal.projects.autoCompleteOrder, {
      orderId,
      submittedAt: second.submittedAt,
    });
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("completed");
  });

  it("treats an already scheduled job without submittedAt as legacy", async () => {
    const t = startT();
    const clientId = await seedUser(t, "legacy-job-client@college.edu");
    const freelancerId = await seedUser(t, "legacy-job-freelancer@college.edu");

    const freshId = await seedOrder(t, clientId, freelancerId, {
      status: "submitted",
      submittedAt: Date.now(),
    });
    await seedPayment(t, freshId, "funded", "pay_fresh_1");
    await t.mutation(internal.projects.autoCompleteOrder, { orderId: freshId });
    expect((await t.run((ctx) => ctx.db.get(freshId)))!.status).toBe("submitted");

    const oldId = await seedOrder(t, clientId, freelancerId, {
      status: "submitted",
      submittedAt: Date.now() - 4 * DAY,
    });
    await seedPayment(t, oldId, "funded", "pay_old_1");
    await t.mutation(internal.projects.autoCompleteOrder, { orderId: oldId });
    expect((await t.run((ctx) => ctx.db.get(oldId)))!.status).toBe("completed");

    const unpaidOldId = await seedOrder(t, clientId, freelancerId, {
      status: "submitted",
      submittedAt: Date.now() - 4 * DAY,
    });
    await t.mutation(internal.projects.autoCompleteOrder, {
      orderId: unpaidOldId,
    });
    expect((await t.run((ctx) => ctx.db.get(unpaidOldId)))!.status).toBe(
      "submitted"
    );
  });

  it("schedules a new auto-complete job when an admin dismisses a dispute", async () => {
    const t = startT();
    const clientId = await seedUser(t, "dismiss2-client@college.edu");
    const freelancerId = await seedUser(t, "dismiss2-freelancer@college.edu");
    const adminId = await seedAdmin(t, "dismiss2-admin@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "active",
    });
    await seedPayment(t, orderId, "funded", "pay_dismiss_1");

    await asUser(t, freelancerId).mutation(api.projects.submitDelivery, {
      orderId,
      message: "Finished the landing page.",
    });
    const submitted = (await t.run((ctx) => ctx.db.get(orderId)))!;
    const submittedAt = submitted.submittedAt!;
    const oldJobId = submitted.autoCompleteJobId!;

    const disputeId = await asUser(t, clientId).mutation(api.disputes.openDispute, {
      orderId,
      reason: "We need support to check the delivery scope.",
      amount: 1000,
    });
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("disputed");

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_general",
      notes: "Both parties agreed the delivery is fine; closing the ticket.",
    });

    const restored = (await t.run((ctx) => ctx.db.get(orderId)))!;
    expect(restored.status).toBe("submitted");
    expect(restored.autoCompleteJobId).toBeTruthy();
    expect(restored.autoCompleteJobId).not.toBe(oldJobId);

    const jobs = await scheduledJobs(t);
    expect(jobs.find((job: any) => job._id === oldJobId)?.state?.kind).toBe(
      "canceled"
    );
    const newJob = jobs.find(
      (job: any) =>
        String(job.name).includes("autoCompleteOrder") &&
        job.state?.kind === "pending" &&
        job.args?.[0]?.orderId === orderId
    );
    expect(newJob).toBeTruthy();
    expect(newJob.args[0].submittedAt).toBe(submittedAt);
  });
});

describe("dispute dismissal — restore previous status", () => {
  it("restores the exact status the order had before the dispute", async () => {
    const t = startT();
    const clientId = await seedUser(t, "restore-rev-client@college.edu");
    const freelancerId = await seedUser(t, "restore-rev-freelancer@college.edu");
    const adminId = await seedAdmin(t, "restore-rev-admin@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "revision_requested",
      submittedAt: Date.now(),
      deliveryMessage: "First delivery waiting for changes.",
    });
    await seedPayment(t, orderId, "funded", "pay_restore_rev");

    const disputeId = await asUser(t, clientId).mutation(api.disputes.openDispute, {
      orderId,
      reason: "Checking the revision scope with support.",
      amount: 1000,
    });
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("disputed");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.statusBeforeDispute).toBe(
      "revision_requested"
    );

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_general",
      notes: "The revision request still stands; closing the ticket.",
    });

    const restored = (await t.run((ctx) => ctx.db.get(orderId)))!;
    expect(restored.status).toBe("revision_requested");
    expect(restored.statusBeforeDispute).toBeUndefined();

    // A revision is not a submission, so no auto-complete job is scheduled.
    const jobs = await scheduledJobs(t);
    expect(
      jobs.some(
        (job: any) =>
          String(job.name).includes("autoCompleteOrder") &&
          job.state?.kind === "pending" &&
          job.args?.[0]?.orderId === orderId
      )
    ).toBe(false);
  });

  it("restores submitted using only the order's submittedAt", async () => {
    const t = startT();
    const clientId = await seedUser(t, "restore-sub-client@college.edu");
    const freelancerId = await seedUser(t, "restore-sub-freelancer@college.edu");
    const adminId = await seedAdmin(t, "restore-sub-admin@college.edu");
    const submittedAt = Date.now();
    const deliveredAt = submittedAt - 5 * DAY;
    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "submitted",
      submittedAt,
      deliveredAt,
      deliveryMessage: "Finished the landing page.",
    });
    await seedPayment(t, orderId, "funded", "pay_restore_sub");

    const disputeId = await asUser(t, clientId).mutation(api.disputes.openDispute, {
      orderId,
      reason: "Checking the delivery scope with support.",
      amount: 1000,
    });
    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_general",
      notes: "The delivery stands; closing the ticket.",
    });

    const restored = (await t.run((ctx) => ctx.db.get(orderId)))!;
    expect(restored.status).toBe("submitted");
    expect(restored.statusBeforeDispute).toBeUndefined();

    const jobs = await scheduledJobs(t);
    const newJob = jobs.find(
      (job: any) =>
        String(job.name).includes("autoCompleteOrder") &&
        job.state?.kind === "pending" &&
        job.args?.[0]?.orderId === orderId
    );
    expect(newJob).toBeTruthy();
    expect(newJob.args[0].submittedAt).toBe(submittedAt);
    expect(newJob.args[0].submittedAt).not.toBe(deliveredAt);
  });

  it("does not fall back to deliveredAt in the auto-complete job arguments", async () => {
    const t = startT();
    const clientId = await seedUser(t, "restore-nosub-client@college.edu");
    const freelancerId = await seedUser(t, "restore-nosub-freelancer@college.edu");
    const adminId = await seedAdmin(t, "restore-nosub-admin@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "submitted",
      deliveredAt: Date.now() - 4 * DAY,
      deliveryMessage: "Legacy delivery without submittedAt.",
    });
    await seedPayment(t, orderId, "funded", "pay_restore_nosub");

    const disputeId = await asUser(t, clientId).mutation(api.disputes.openDispute, {
      orderId,
      reason: "Checking a legacy delivery with support.",
      amount: 1000,
    });
    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_general",
      notes: "The legacy delivery stands; closing the ticket.",
    });

    const restored = (await t.run((ctx) => ctx.db.get(orderId)))!;
    expect(restored.status).toBe("submitted");

    const jobs = await scheduledJobs(t);
    const newJob = jobs.find(
      (job: any) =>
        String(job.name).includes("autoCompleteOrder") &&
        job.state?.kind === "pending" &&
        job.args?.[0]?.orderId === orderId
    );
    expect(newJob).toBeTruthy();
    expect(newJob.args[0].submittedAt).toBeUndefined();
  });
});

describe("dispute resolution on an already final order", () => {
  async function seedOpenDispute(
    t: Harness,
    orderId: any,
    creatorId: any,
    amount = 300
  ) {
    return await t.run((ctx) =>
      ctx.db.insert("disputes", {
        orderId,
        creatorId,
        reason: "The order was settled while the ticket was still open.",
        description: "The order was settled while the ticket was still open.",
        amount,
        status: "open",
      })
    );
  }

  it("closes a refund ticket without changing an already cancelled order", async () => {
    const t = startT();
    const adminId = await seedAdmin(t, "final-refund-admin@college.edu");
    const clientId = await seedUser(t, "final-refund-client@college.edu");
    const freelancerId = await seedUser(t, "final-refund-freelancer@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "cancelled",
    });
    const paymentId = await seedPayment(t, orderId, "funded", "pay_final_refund");
    await t.run((ctx) =>
      ctx.db.patch(paymentId, { status: "refunded" })
    );
    const disputeId = await seedOpenDispute(t, orderId, clientId);

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_refund",
      notes: "The order was already cancelled by the payment flow.",
    });

    expect((await t.run((ctx) => ctx.db.get(disputeId)))!.status).toBe(
      "resolved_refund"
    );
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("cancelled");
    const jobs = await scheduledJobs(t);
    expect(
      jobs.some(
        (job: any) =>
          String(job.name).includes("refundPaymentForDispute") &&
          job.args?.[0]?.orderId === orderId
      )
    ).toBe(true);
  });

  it("closes a release ticket without changing an already completed order", async () => {
    const t = startT();
    const adminId = await seedAdmin(t, "final-release-admin@college.edu");
    const clientId = await seedUser(t, "final-release-client@college.edu");
    const freelancerId = await seedUser(t, "final-release-freelancer@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "completed",
    });
    const paymentId = await seedPayment(t, orderId, "funded", "pay_final_release");
    await t.run((ctx) => ctx.db.patch(paymentId, { status: "released" }));
    const disputeId = await seedOpenDispute(t, orderId, freelancerId);

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_release",
      notes: "The order was already completed; retrying the release.",
    });

    expect((await t.run((ctx) => ctx.db.get(disputeId)))!.status).toBe(
      "resolved_release"
    );
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("completed");
    const jobs = await scheduledJobs(t);
    expect(
      jobs.some(
        (job: any) =>
          String(job.name).includes("releaseEscrowForDispute") &&
          job.args?.[0]?.orderId === orderId
      )
    ).toBe(true);
  });

  it("closes a partial ticket without changing an already completed order", async () => {
    const t = startT();
    const adminId = await seedAdmin(t, "final-partial-admin@college.edu");
    const clientId = await seedUser(t, "final-partial-client@college.edu");
    const freelancerId = await seedUser(t, "final-partial-freelancer@college.edu");
    await seedFreelancerProfile(t, freelancerId);
    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "completed",
    });
    await seedPayment(t, orderId, "funded", "pay_final_partial");
    const disputeId = await seedOpenDispute(t, orderId, clientId, 300);

    await asUser(t, adminId).mutation(api.disputes.resolveDispute, {
      disputeId,
      resolution: "resolved_partial",
      refundAmount: 300,
      notes: "The order was already completed; retrying the split settlement.",
    });

    expect((await t.run((ctx) => ctx.db.get(disputeId)))!.status).toBe(
      "resolved_partial"
    );
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("completed");
    const jobs = await scheduledJobs(t);
    expect(
      jobs.some(
        (job: any) =>
          String(job.name).includes("settleDisputePartially") &&
          job.args?.[0]?.orderId === orderId
      )
    ).toBe(true);
  });

  it("tells the admin to dismiss when the final status does not match", async () => {
    const t = startT();
    const adminId = await seedAdmin(t, "final-mismatch-admin@college.edu");
    const clientId = await seedUser(t, "final-mismatch-client@college.edu");
    const freelancerId = await seedUser(t, "final-mismatch-freelancer@college.edu");

    // A cancelled order cannot be completed by a release.
    const cancelledId = await seedOrder(t, clientId, freelancerId, {
      status: "cancelled",
    });
    const cancelledPayment = await seedPayment(
      t,
      cancelledId,
      "funded",
      "pay_mismatch_release"
    );
    await t.run((ctx) => ctx.db.patch(cancelledPayment, { status: "released" }));
    const releaseTicket = await seedOpenDispute(t, cancelledId, freelancerId);

    await expect(
      asUser(t, adminId).mutation(api.disputes.resolveDispute, {
        disputeId: releaseTicket,
        resolution: "resolved_release",
        notes: "Trying to release a cancelled order.",
      })
    ).rejects.toThrow(/dismiss the ticket/i);
    expect((await t.run((ctx) => ctx.db.get(releaseTicket)))!.status).toBe("open");
    expect((await t.run((ctx) => ctx.db.get(cancelledId)))!.status).toBe(
      "cancelled"
    );

    // A completed order cannot be refunded.
    const completedId = await seedOrder(t, clientId, freelancerId, {
      status: "completed",
    });
    const completedPayment = await seedPayment(
      t,
      completedId,
      "funded",
      "pay_mismatch_refund"
    );
    await t.run((ctx) => ctx.db.patch(completedPayment, { status: "refunded" }));
    const refundTicket = await seedOpenDispute(t, completedId, clientId);

    await expect(
      asUser(t, adminId).mutation(api.disputes.resolveDispute, {
        disputeId: refundTicket,
        resolution: "resolved_refund",
        notes: "Trying to refund a completed order.",
      })
    ).rejects.toThrow(/dismiss the ticket/i);
    expect((await t.run((ctx) => ctx.db.get(refundTicket)))!.status).toBe("open");
    expect((await t.run((ctx) => ctx.db.get(completedId)))!.status).toBe(
      "completed"
    );
  });
});

describe("order state machine — webhook and admin settlement", () => {
  it("closes any non-final order on a provider refund", async () => {
    const t = startT();
    const clientId = await seedUser(t, "refund-client@college.edu");
    const freelancerId = await seedUser(t, "refund-freelancer@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "submitted",
    });
    await seedPayment(t, orderId, "funded", "pay_provider_1");

    const outcome = await t.mutation(internal.payments.applyProviderRefund, {
      razorpayPaymentId: "pay_provider_1",
      refundedAmount: 1000,
    });
    expect(outcome).toBe("full");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("cancelled");
  });

  it("never throws when a webhook cannot move the order", async () => {
    const t = startT();
    const clientId = await seedUser(t, "hook-client@college.edu");
    const freelancerId = await seedUser(t, "hook-freelancer@college.edu");
    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "cancelled",
    });
    const paymentId = await seedPayment(t, orderId, "pending", "pay_hook_1");

    await expect(
      t.mutation(internal.payments.markAsFunded, {
        razorpayOrderId: (
          await t.run((ctx) => ctx.db.get(paymentId))
        )!.razorpayOrderId,
        razorpayPaymentId: "pay_hook_1",
        amount: 100_000,
        currency: "INR",
      })
    ).resolves.toBeNull();

    // Capture is flagged for refund, and the closed order stays closed.
    expect((await t.run((ctx) => ctx.db.get(paymentId)))!.status).toBe("refunding");
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("cancelled");
  });

  it("lets an admin settle any non-final funded order and retry a failed settlement", async () => {
    const t = startT();
    const adminId = await seedAdmin(t, "settle-admin@college.edu");
    const clientId = await seedUser(t, "settle-client@college.edu");
    const freelancerId = await seedUser(t, "settle-freelancer@college.edu");

    // Any non-final status can be refunded.
    const activeId = await seedOrder(t, clientId, freelancerId, {
      status: "active",
    });
    await seedPayment(t, activeId, "funded", "pay_settle_active");
    await asUser(t, adminId).mutation(api.adminOps.adminResolveOrder, {
      orderId: activeId,
      action: "refund",
    });
    expect((await t.run((ctx) => ctx.db.get(activeId)))!.status).toBe("cancelled");

    // Retry of the failed refund on the cancelled order still works.
    await expect(
      asUser(t, adminId).mutation(api.adminOps.adminResolveOrder, {
        orderId: activeId,
        action: "refund",
      })
    ).resolves.toBeNull();
    expect((await t.run((ctx) => ctx.db.get(activeId)))!.status).toBe("cancelled");

    // Any non-final status can be released, but a completed order cannot be refunded.
    const submittedId = await seedOrder(t, clientId, freelancerId, {
      status: "submitted",
    });
    await seedPayment(t, submittedId, "funded", "pay_settle_submitted");
    await asUser(t, adminId).mutation(api.adminOps.adminResolveOrder, {
      orderId: submittedId,
      action: "release",
    });
    expect((await t.run((ctx) => ctx.db.get(submittedId)))!.status).toBe(
      "completed"
    );
    await expect(
      asUser(t, adminId).mutation(api.adminOps.adminResolveOrder, {
        orderId: submittedId,
        action: "refund",
      })
    ).rejects.toThrow(/already finalised/i);

    // Retry of the failed release on the completed order still works.
    await expect(
      asUser(t, adminId).mutation(api.adminOps.adminResolveOrder, {
        orderId: submittedId,
        action: "release",
      })
    ).resolves.toBeNull();
    expect((await t.run((ctx) => ctx.db.get(submittedId)))!.status).toBe(
      "completed"
    );
  });
});

describe("order state machine — normal flow", () => {
  it("pays, delivers, revises, delivers and approves", async () => {
    const t = startT();
    const clientId = await seedUser(t, "flow2-client@college.edu");
    const freelancerId = await seedUser(t, "flow2-freelancer@college.edu");
    await seedFreelancerProfile(t, freelancerId);

    const orderId = await seedOrder(t, clientId, freelancerId, {
      status: "pending_payment",
      deadline: undefined,
    });
    const paymentId = await seedPayment(t, orderId, "pending", "pay_flow2");
    const payment = (await t.run((ctx) => ctx.db.get(paymentId)))!;

    await t.mutation(internal.payments.markAsFunded, {
      razorpayOrderId: payment.razorpayOrderId,
      razorpayPaymentId: "pay_flow2",
      amount: 100_000,
      currency: "INR",
    });
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("active");

    await asUser(t, freelancerId).mutation(api.projects.submitDelivery, {
      orderId,
      message: "First delivery.",
    });
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("submitted");

    await asUser(t, clientId).mutation(api.projects.requestRevision, {
      orderId,
      notes: "Please adjust the footer.",
    });
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe(
      "revision_requested"
    );

    await asUser(t, freelancerId).mutation(api.projects.submitDelivery, {
      orderId,
      message: "Second delivery.",
    });
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("submitted");

    await asUser(t, clientId).mutation(api.projects.completeOrderAndReleaseFunds, {
      orderId,
    });
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe("completed");
  });
});

describe("account deletion — OTP cleanup", () => {
  it("removes OTP rows stored with the normalised lowercase email", async () => {
    const t = startT();
    const userId = await seedUser(t, "  Mixed.Case@College.edu  ");

    const otpId = await t.run((ctx) =>
      ctx.db.insert("emailVerifications", {
        email: "mixed.case@college.edu",
        otp: "hash",
        expiresAt: Date.now() + 60_000,
        verified: false,
        userId,
      })
    );

    await t.mutation(internal.accounts.performAccountDeletion, { userId });
    expect(await t.run((ctx) => ctx.db.get(otpId))).toBeNull();
  });
});
