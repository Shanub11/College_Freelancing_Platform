import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";

/**
 * Piece 10: safety before real users.
 *
 * 1. PAYMENTS_ENABLED gates new money entry points, never settlement paths.
 * 2. College email domains are flagged, never blocked.
 * 3. OTPs never come from Math.random.
 * 4. Every saving mutation validates file type and size on the server.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

const originalPaymentsEnabled = process.env.PAYMENTS_ENABLED;
const originalBrevoKey = process.env.BREVO_API_KEY;
const originalAdminEmails = process.env.ADMIN_EMAILS;
const originalSiteUrl = process.env.CONVEX_SITE_URL;

function restoreEnv() {
  if (originalPaymentsEnabled !== undefined) {
    process.env.PAYMENTS_ENABLED = originalPaymentsEnabled;
  } else {
    delete process.env.PAYMENTS_ENABLED;
  }
  if (originalBrevoKey !== undefined) {
    process.env.BREVO_API_KEY = originalBrevoKey;
  } else {
    delete process.env.BREVO_API_KEY;
  }
  if (originalAdminEmails !== undefined) {
    process.env.ADMIN_EMAILS = originalAdminEmails;
  } else {
    delete process.env.ADMIN_EMAILS;
  }
  if (originalSiteUrl !== undefined) {
    process.env.CONVEX_SITE_URL = originalSiteUrl;
  } else {
    delete process.env.CONVEX_SITE_URL;
  }
}

async function drain(t: Harness) {
  for (let i = 0; i < 2; i++) {
    await new Promise((resolve) => setTimeout(resolve, 30));
    await t.finishInProgressScheduledFunctions();
  }
}

async function seedUser(t: Harness, email: string, verified = false) {
  return await t.run((ctx) =>
    ctx.db.insert("users", {
      email,
      ...(verified ? { emailVerificationTime: Date.now() } : {}),
    })
  );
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
      firstName: "Test",
      lastName: "User",
      isVerified: true,
      totalReviews: 0,
      emailVerified: true,
      ...overrides,
    })
  );
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|piece10-session` });
}

async function seedGig(t: Harness, freelancerId: any) {
  return await t.run((ctx) =>
    ctx.db.insert("gigs", {
      freelancerId,
      title: "Landing page build",
      description: "A landing page build long enough to satisfy schema checks.",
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

async function seedProposal(t: Harness, clientId: any, freelancerId: any) {
  const projectId = await t.run((ctx) =>
    ctx.db.insert("projectRequests", {
      clientId,
      title: "Build a dashboard",
      description: "A long enough project description for the test fixture.",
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
      coverLetter: "I can build this dashboard for you with clean React code.",
      proposedPrice: 800,
      deliveryTime: 4,
      status: "pending",
    })
  );
  return { projectId, proposalId };
}

describe("PAYMENTS_ENABLED gate", () => {
  beforeEach(() => {
    delete process.env.PAYMENTS_ENABLED;
    delete process.env.BREVO_API_KEY;
  });
  afterEach(() => {
    restoreEnv();
    vi.restoreAllMocks();
  });

  it("blocks accept proposal, direct hire, checkout and payout setup when not true", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "gate-client@college.edu", true);
    const freelancerId = await seedUser(t, "gate-freelancer@college.edu", true);
    await seedProfile(t, clientId, { userType: "client" });
    await seedProfile(t, freelancerId, {
      userType: "freelancer",
      isPayoutReady: true,
      razorpayAccountId: "acc_gate",
    });
    const gigId = await seedGig(t, freelancerId);
    const { proposalId } = await seedProposal(t, clientId, freelancerId);
    const orderId = await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId,
        freelancerId,
        title: "Checkout order",
        description: "An order waiting for payment",
        price: 1000,
        deliveryTime: 3,
        status: "pending_payment",
      })
    );

    const openingSoon = /Payments are opening soon/;

    await expect(
      asUser(t, clientId).mutation(api.proposals.acceptProposal, { proposalId })
    ).rejects.toThrow(openingSoon);

    await expect(
      asUser(t, clientId).mutation(api.projects.createDirectOrder, {
        freelancerId,
        gigId,
        title: "Landing page",
        description: "Please build the landing page",
      })
    ).rejects.toThrow(openingSoon);

    await expect(
      asUser(t, clientId).action(api.paymentActions.createRazorpayOrder, {
        orderId,
      })
    ).rejects.toThrow(openingSoon);

    await expect(
      asUser(t, freelancerId).action(
        api.paymentActions.saveBankDetailsAndStartRouteOnboarding,
        {
          accountHolderName: "Gate Freelancer",
          ifsc: "SBIN0001234",
          accountNumber: "12345678901",
          stakeholderPhone: "9876543210",
          stakeholderPan: "ABCDE1234F",
        }
      )
    ).rejects.toThrow(openingSoon);

    await expect(
      asUser(t, freelancerId).mutation(api.profiles.saveBankDetails, {
        accountHolderName: "Gate Freelancer",
        ifsc: "SBIN0001234",
        accountNumber: "12345678901",
      })
    ).rejects.toThrow(openingSoon);

    // Nothing was written by any blocked attempt.
    expect((await t.run((ctx) => ctx.db.get(proposalId)))!.status).toBe("pending");
    expect(await t.run((ctx) => ctx.db.query("orders").collect())).toHaveLength(1);
  });

  it("only treats the exact string true as enabled", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "flag-client@college.edu", true);
    const freelancerId = await seedUser(t, "flag-freelancer@college.edu", true);
    await seedProfile(t, clientId, { userType: "client" });
    await seedProfile(t, freelancerId, {
      userType: "freelancer",
      isPayoutReady: true,
      razorpayAccountId: "acc_flag",
    });
    const gigId = await seedGig(t, freelancerId);
    const args = {
      freelancerId,
      gigId,
      title: "Landing page",
      description: "Please build the landing page",
    };

    process.env.PAYMENTS_ENABLED = "TRUE";
    await expect(
      asUser(t, clientId).mutation(api.projects.createDirectOrder, args)
    ).rejects.toThrow(/Payments are opening soon/);

    process.env.PAYMENTS_ENABLED = "true";
    const orderId = await asUser(t, clientId).mutation(
      api.projects.createDirectOrder,
      args
    );
    expect((await t.run((ctx) => ctx.db.get(orderId)))!.status).toBe(
      "pending_payment"
    );
    await drain(t);
  });

  it("does not block webhooks, refunds or releases for existing orders", async () => {
    const t = convexTest(schema, modules);
    delete process.env.PAYMENTS_ENABLED;

    const clientId = await seedUser(t, "settle-client@college.edu", true);
    const freelancerId = await seedUser(t, "settle-freelancer@college.edu", true);
    await seedProfile(t, clientId, { userType: "client" });
    await seedProfile(t, freelancerId, { isPayoutReady: true });

    const pendingOrder = await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId,
        freelancerId,
        title: "Webhook order",
        description: "Awaiting capture",
        price: 1000,
        deliveryTime: 3,
        status: "pending_payment",
      })
    );
    const pendingPayment = await t.run((ctx) =>
      ctx.db.insert("payments", {
        orderId: pendingOrder,
        razorpayOrderId: "order_webhook_1",
        amount: 1000,
        status: "pending",
      })
    );

    // Webhook funding path.
    await t.mutation(internal.payments.markAsFunded, {
      razorpayOrderId: "order_webhook_1",
      razorpayPaymentId: "pay_webhook_1",
      amount: 100000,
      currency: "INR",
    });
    expect((await t.run((ctx) => ctx.db.get(pendingPayment)))!.status).toBe("funded");

    // Release path.
    const releaseClaim = await t.mutation(internal.payments.claimEscrowRelease, {
      paymentId: pendingPayment,
    });
    expect(releaseClaim.claimed).toBe(true);

    // Refund path.
    const fundedOrder = await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId,
        freelancerId,
        title: "Refund order",
        description: "Refund fixture",
        price: 1000,
        deliveryTime: 3,
        status: "cancelled",
      })
    );
    const fundedPayment = await t.run((ctx) =>
      ctx.db.insert("payments", {
        orderId: fundedOrder,
        razorpayOrderId: "order_refund_1",
        razorpayPaymentId: "pay_refund_1",
        amount: 1000,
        status: "funded",
      })
    );
    const refundClaim = await t.mutation(internal.payments.claimEscrowRefund, {
      paymentId: fundedPayment,
    });
    expect(refundClaim.claimed).toBe(true);
    await drain(t);
  });
});

describe("OTPs never use Math.random", () => {
  afterEach(() => {
    restoreEnv();
    vi.restoreAllMocks();
  });

  it("sends an OTP from the cryptographic generator", async () => {
    const t = convexTest(schema, modules);
    delete process.env.BREVO_API_KEY;
    const userId = await seedUser(t, "otp-secure@college.edu");
    await seedProfile(t, userId, { userType: "freelancer" });

    const cryptoSpy = vi.spyOn(crypto, "getRandomValues");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await asUser(t, userId).action(api.verification.sendOtpEmail, {
      email: "otp-secure@college.edu",
    });

    expect(cryptoSpy).toHaveBeenCalled();
    const logged = warn.mock.calls.map((call) => call.join(" ")).join("\n");
    expect(logged).toMatch(/\b\d{6}\b/);
  });

  it("generates six digits from a cryptographic generator and never Math.random", async () => {
    const { generateOtp } = await import("../convex/lib/brevo");
    const mathRandom = vi.spyOn(Math, "random").mockImplementation(() => {
      throw new Error("Math.random must not generate OTPs");
    });
    const cryptoSpy = vi.spyOn(crypto, "getRandomValues");

    for (let i = 0; i < 20; i++) {
      expect(generateOtp()).toMatch(/^\d{6}$/);
    }
    expect(cryptoSpy).toHaveBeenCalled();
    expect(mathRandom).not.toHaveBeenCalled();
  });
});

async function storeAndValidateDoc(
  t: Harness,
  userId: any,
  type = "image/png"
) {
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob(["doc-bytes"], { type }))
  );
  await t.run((ctx) => (ctx.db as any).patch(storageId, { contentType: type }));
  await asUser(t, userId).mutation(api.storage.validateUpload, {
    storageId,
    category: "verification_doc",
  });
  return storageId;
}

async function seedVerifiedCollegeEmail(t: Harness, email: string, userId: any) {
  await t.run((ctx) =>
    ctx.db.insert("emailVerifications", {
      email,
      otp: "",
      expiresAt: Date.now() + 60_000,
      verified: true,
      userId,
    })
  );
}

describe("college email domains are flagged, not blocked", () => {
  beforeEach(() => {
    delete process.env.BREVO_API_KEY;
    process.env.ADMIN_EMAILS = "ops@collegegig.in";
    process.env.CONVEX_SITE_URL = "https://test.convex.site";
  });
  afterEach(() => {
    restoreEnv();
    vi.restoreAllMocks();
  });

  it("accepts every domain and marks unrecognised ones for the admin", async () => {
    const t = convexTest(schema, modules);
    const cases = [
      { email: "student@gmail.com", unrecognised: true },
      { email: "student@college.ac.in", unrecognised: false },
      { email: "student@college.edu.in", unrecognised: false },
      { email: "student@college.edu", unrecognised: false },
      { email: "student@college.res.in", unrecognised: false },
    ];

    for (const [index, entry] of cases.entries()) {
      const userId = await seedUser(t, `domain-${index}@login.edu`, true);
      await seedProfile(t, userId, { userType: "freelancer" });
      await seedVerifiedCollegeEmail(t, entry.email, userId);
      const studentId = await storeAndValidateDoc(t, userId);
      const govtId = await storeAndValidateDoc(t, userId);

      await asUser(t, userId).mutation(api.profiles.submitForVerification, {
        collegeEmail: entry.email,
        collegeName: "Test College",
        course: "B.Tech",
        department: "CSE",
        graduationYear: 2027,
        studentId,
        govtId,
      });

      const request = await t.run((ctx) =>
        ctx.db
          .query("verificationRequests")
          .withIndex("by_user", (q) => q.eq("userId", userId))
          .first()
      );
      expect(request?.status).toBe("pending");
      expect(request?.unrecognisedDomain).toBe(entry.unrecognised);
    }

    // The admin sees the flag on the pending request.
    const adminId = await seedUser(t, "ops@collegegig.in", true);
    await seedProfile(t, adminId, { userType: "admin", isAdmin: true });
    const pending = await asUser(t, adminId).query(
      api.profiles.getPendingVerifications
    );
    const gmailRequest = pending.find(
      (request: any) => request.collegeEmail === "student@gmail.com"
    );
    expect(gmailRequest?.unrecognisedDomain).toBe(true);
  });
});

async function storeRawFile(
  t: Harness,
  options: { type?: string; size?: number } = {}
) {
  const type = options.type ?? "image/png";
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob(["file-bytes"], { type }))
  );
  await t.run((ctx) =>
    (ctx.db as any).patch(storageId, {
      contentType: type,
      ...(options.size !== undefined ? { size: options.size } : {}),
    })
  );
  return storageId;
}

async function uploadRecordFor(
  t: Harness,
  storageId: any,
  ownerId: any,
  category: string
) {
  await t.run((ctx) =>
    ctx.db.insert("uploads", { storageId, ownerId, category })
  );
  return storageId;
}

describe("saving mutations validate file type and size on the server", () => {
  beforeEach(() => {
    delete process.env.BREVO_API_KEY;
  });
  afterEach(() => {
    restoreEnv();
    vi.restoreAllMocks();
  });

  it("rejects a forbidden type and an oversized image when updating a profile", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "file-profile@college.edu");
    await seedProfile(t, userId);

    const badType = await uploadRecordFor(
      t,
      await storeRawFile(t, { type: "application/x-msdownload" }),
      userId,
      "profile_image"
    );
    await expect(
      asUser(t, userId).mutation(api.profiles.updateProfile, {
        profilePicture: badType,
      })
    ).rejects.toThrow(/invalid file type/i);

    const tooBig = await uploadRecordFor(
      t,
      await storeRawFile(t, {
        type: "image/png",
        size: 6 * 1024 * 1024,
      }),
      userId,
      "profile_image"
    );
    await expect(
      asUser(t, userId).mutation(api.profiles.updateProfile, {
        profilePicture: tooBig,
      })
    ).rejects.toThrow(/exceeds/i);
  });

  it("rejects a bad type when creating a profile", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "file-create@college.edu");
    const badType = await uploadRecordFor(
      t,
      await storeRawFile(t, { type: "text/html" }),
      userId,
      "profile_image"
    );

    await expect(
      asUser(t, userId).mutation(api.profiles.createProfile, {
        userType: "freelancer",
        firstName: "New",
        lastName: "User",
        profilePicture: badType,
      })
    ).rejects.toThrow(/invalid file type/i);
  });

  it("rejects a non-image file on a gig", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "file-gig@college.edu");
    await seedProfile(t, userId);
    const badType = await uploadRecordFor(
      t,
      await storeRawFile(t, { type: "application/pdf" }),
      userId,
      "gig_image"
    );

    await expect(
      asUser(t, userId).mutation(api.gigs.createGig, {
        title: "Build a landing page",
        description:
          "I will build a responsive landing page for your startup with modern React.",
        category: "web",
        tags: ["react"],
        basePrice: 500,
        deliveryTime: 3,
        images: [badType],
      })
    ).rejects.toThrow(/invalid file type/i);
  });

  it("rejects an oversized chat attachment", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "file-chat-client@college.edu");
    const freelancerId = await seedUser(t, "file-chat-free@college.edu");
    await seedProfile(t, clientId, { userType: "client" });
    await seedProfile(t, freelancerId);
    const conversationId = await t.run((ctx) =>
      ctx.db.insert("conversations", {
        clientId,
        freelancerId,
        participant1Id: clientId,
        participant2Id: freelancerId,
        updatedAt: Date.now(),
        clientUnreadCount: 0,
        freelancerUnreadCount: 0,
      })
    );
    const tooBig = await uploadRecordFor(
      t,
      await storeRawFile(t, { type: "image/png", size: 6 * 1024 * 1024 }),
      clientId,
      "chat_attachment"
    );

    await expect(
      asUser(t, clientId).mutation(api.chat.sendMessage, {
        conversationId,
        text: "Here is an oversized file.",
        attachment: tooBig,
      })
    ).rejects.toThrow(/exceeds/i);
  });

  it("rejects a bad type on a delivery attachment", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "file-del-client@college.edu");
    const freelancerId = await seedUser(t, "file-del-free@college.edu");
    await seedProfile(t, clientId, { userType: "client" });
    await seedProfile(t, freelancerId);
    const orderId = await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId,
        freelancerId,
        title: "Delivery order",
        description: "Delivery fixture",
        price: 1000,
        deliveryTime: 3,
        status: "active",
      })
    );
    const badType = await uploadRecordFor(
      t,
      await storeRawFile(t, { type: "application/x-sh" }),
      freelancerId,
      "delivery_attachment"
    );

    await expect(
      asUser(t, freelancerId).mutation(api.projects.submitDelivery, {
        orderId,
        message: "Here is the delivery.",
        attachment: badType,
      })
    ).rejects.toThrow(/invalid file type/i);
  });

  it("rejects a bad verification document type", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "file-kyc@college.edu");
    await seedProfile(t, userId);
    await seedVerifiedCollegeEmail(t, "kyc-file@college.edu", userId);
    const badDoc = await uploadRecordFor(
      t,
      await storeRawFile(t, { type: "text/html" }),
      userId,
      "verification_doc"
    );
    const goodDoc = await storeAndValidateDoc(t, userId);

    await expect(
      asUser(t, userId).mutation(api.profiles.submitForVerification, {
        collegeEmail: "kyc-file@college.edu",
        collegeName: "Test College",
        course: "B.Tech",
        department: "CSE",
        graduationYear: 2027,
        studentId: badDoc,
        govtId: goodDoc,
      })
    ).rejects.toThrow(/invalid file type/i);
  });
});
