import { convexTest } from "convex-test";
import { afterEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";

/**
 * Piece 2: uploaded files belong to the user who validated them. No user can
 * save another user's storage file on any record, and an unclaimed file can
 * only be claimed while it is fresh.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

afterEach(() => {
  vi.restoreAllMocks();
});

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
      firstName: "Test",
      lastName: "User",
      isVerified: true,
      totalReviews: 0,
      ...overrides,
    })
  );
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|upload-owner-session` });
}

async function storeFile(t: Harness, type = "image/png") {
  const storageId = await t.run((ctx) =>
    ctx.storage.store(new Blob(["file-bytes"], { type }))
  );
  // convex-test's storage.store does not record contentType on the _storage
  // system row, while real Convex does. Add it so validateUpload can read it.
  await t.run((ctx) =>
    (ctx.db as any).patch(storageId, { contentType: type })
  );
  return storageId;
}

async function uploadFor(
  t: Harness,
  userId: any,
  category: "profile_image" | "chat_attachment" | "verification_doc" | "gig_image",
  type = "image/png"
) {
  const storageId = await storeFile(t, type);
  await asUser(t, userId).mutation(api.storage.validateUpload, {
    storageId,
    category,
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

async function uploadRow(t: Harness, storageId: any) {
  return await t.run((ctx) =>
    ctx.db
      .query("uploads")
      .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
      .first()
  );
}

async function drain(t: Harness) {
  for (let i = 0; i < 2; i++) {
    await new Promise((resolve) => setTimeout(resolve, 30));
    await t.finishInProgressScheduledFunctions();
  }
}

describe("validateUpload ownership", () => {
  it("records the owner and rejects another user for any category", async () => {
    const t = convexTest(schema, modules);
    const userA = await seedUser(t, "a@college.edu");
    const userB = await seedUser(t, "b@college.edu");

    const storageId = await uploadFor(t, userA, "profile_image");

    const row = await uploadRow(t, storageId);
    expect(row?.ownerId).toBe(userA);
    expect(row?.category).toBe("profile_image");

    for (const category of [
      "profile_image",
      "chat_attachment",
      "verification_doc",
      "gig_image",
    ] as const) {
      await expect(
        asUser(t, userB).mutation(api.storage.validateUpload, {
          storageId,
          category,
        })
      ).rejects.toThrow(/do not own/i);
    }

    // The rejected attempts must not delete or reassign the owner's file.
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull();
    expect((await uploadRow(t, storageId))?.ownerId).toBe(userA);
  });

  it("refuses to claim an unclaimed file older than 15 minutes", async () => {
    const t = convexTest(schema, modules);
    const userA = await seedUser(t, "fresh@college.edu");
    const storageId = await storeFile(t);

    const spy = vi
      .spyOn(Date, "now")
      .mockReturnValue(Date.now() + 16 * 60 * 1000);
    await expect(
      asUser(t, userA).mutation(api.storage.validateUpload, {
        storageId,
        category: "profile_image",
      })
    ).rejects.toThrow(/expired/i);
    spy.mockRestore();

    expect(await uploadRow(t, storageId)).toBeNull();
    expect(await t.run((ctx) => ctx.db.system.get(storageId))).not.toBeNull();

    // A fresh unclaimed upload can still be claimed inside the window.
    const freshId = await storeFile(t);
    await asUser(t, userA).mutation(api.storage.validateUpload, {
      storageId: freshId,
      category: "profile_image",
    });
    expect((await uploadRow(t, freshId))?.ownerId).toBe(userA);
  });
});

describe("saved files must belong to the caller", () => {
  it("blocks another user from saving your profile picture or portfolio image", async () => {
    const t = convexTest(schema, modules);
    const userA = await seedUser(t, "pic-a@college.edu");
    const userB = await seedUser(t, "pic-b@college.edu");
    await seedProfile(t, userA);
    await seedProfile(t, userB);

    const file = await uploadFor(t, userA, "profile_image");

    await expect(
      asUser(t, userB).mutation(api.profiles.updateProfile, {
        profilePicture: file,
      })
    ).rejects.toThrow(/do not own/i);

    await expect(
      asUser(t, userB).mutation(api.profiles.updateProfile, {
        portfolioItems: [
          {
            id: "p1",
            title: "Stolen",
            description: "Someone else's image",
            image: file,
          },
        ],
      })
    ).rejects.toThrow(/do not own/i);

    const userC = await seedUser(t, "pic-c@college.edu");
    await expect(
      asUser(t, userC).mutation(api.profiles.createProfile, {
        userType: "freelancer",
        firstName: "New",
        lastName: "User",
        profilePicture: file,
      })
    ).rejects.toThrow(/do not own/i);

    // The owner can still save their own file.
    await asUser(t, userA).mutation(api.profiles.updateProfile, {
      profilePicture: file,
      portfolioItems: [
        {
          id: "p1",
          title: "Mine",
          description: "My own image",
          image: file,
        },
      ],
    });
    const profile = await t.run((ctx) =>
      ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", userA))
        .unique()
    );
    expect(profile?.profilePicture).toBe(file);
    expect(profile?.portfolioItems?.[0].image).toBe(file);
  });

  it("blocks another user from submitting your verification documents", async () => {
    const t = convexTest(schema, modules);
    const userA = await seedUser(t, "kyc-a@college.edu");
    const userB = await seedUser(t, "kyc-b@college.edu");
    await seedProfile(t, userA);
    await seedProfile(t, userB);
    await seedVerifiedCollegeEmail(t, "kyc-a@college.edu", userA);
    await seedVerifiedCollegeEmail(t, "kyc-b@college.edu", userB);

    const studentId = await uploadFor(t, userA, "verification_doc");
    const govtId = await uploadFor(t, userA, "verification_doc", "application/pdf");
    const bOwnStudentId = await uploadFor(t, userB, "verification_doc");

    const base = {
      collegeName: "Test College",
      course: "B.Tech",
      department: "CSE",
      graduationYear: 2027,
    };

    await expect(
      asUser(t, userB).mutation(api.profiles.submitForVerification, {
        ...base,
        collegeEmail: "kyc-b@college.edu",
        studentId: bOwnStudentId,
        govtId,
      })
    ).rejects.toThrow(/do not own/i);

    // The owner can submit both of their own documents.
    await asUser(t, userA).mutation(api.profiles.submitForVerification, {
      ...base,
      collegeEmail: "kyc-a@college.edu",
      studentId,
      govtId,
    });
    const requests = await t.run((ctx) =>
      ctx.db
        .query("verificationRequests")
        .withIndex("by_user", (q) => q.eq("userId", userA))
        .collect()
    );
    expect(requests).toHaveLength(1);
    expect(requests[0].studentId).toBe(studentId);
    expect(requests[0].govtId).toBe(govtId);
  });

  it("blocks another user from putting your file on a gig", async () => {
    const t = convexTest(schema, modules);
    const userA = await seedUser(t, "gig-a@college.edu");
    const userB = await seedUser(t, "gig-b@college.edu");
    await seedProfile(t, userA);
    await seedProfile(t, userB);

    const aImage = await uploadFor(t, userA, "gig_image");
    const gigArgs = {
      title: "Build a landing page",
      description:
        "I will build a responsive landing page for your startup with modern React.",
      category: "web",
      tags: ["react"],
      basePrice: 500,
      deliveryTime: 3,
    };

    await expect(
      asUser(t, userB).mutation(api.gigs.createGig, {
        ...gigArgs,
        images: [aImage],
      })
    ).rejects.toThrow(/do not own/i);

    const aGigId = await asUser(t, userA).mutation(api.gigs.createGig, {
      ...gigArgs,
      images: [aImage],
    });
    const aGig = await t.run((ctx) => ctx.db.get(aGigId));
    expect(aGig?.images).toEqual([aImage]);
  });

  it("blocks another user from attaching your file to a chat message", async () => {
    const t = convexTest(schema, modules);
    const userA = await seedUser(t, "chat-a@college.edu");
    const userB = await seedUser(t, "chat-b@college.edu");
    await seedProfile(t, userA, { userType: "client" });
    await seedProfile(t, userB);

    const conversationId = await t.run((ctx) =>
      ctx.db.insert("conversations", {
        clientId: userA,
        freelancerId: userB,
        participant1Id: userA,
        participant2Id: userB,
        updatedAt: Date.now(),
        clientUnreadCount: 0,
        freelancerUnreadCount: 0,
      })
    );
    const file = await uploadFor(t, userA, "chat_attachment");

    await expect(
      asUser(t, userB).mutation(api.chat.sendMessage, {
        conversationId,
        text: "Here is someone else's file.",
        attachment: file,
      })
    ).rejects.toThrow(/do not own/i);

    await asUser(t, userA).mutation(api.chat.sendMessage, {
      conversationId,
      text: "Here is my own file.",
      attachment: file,
    });
    const messages = await t.run((ctx) => ctx.db.query("messages").collect());
    expect(messages).toHaveLength(1);
    expect(messages[0].attachment).toBe(file);
    await drain(t);
  });

  it("blocks another user from attaching your file to a delivery", async () => {
    const t = convexTest(schema, modules);
    const client = await seedUser(t, "del-client@college.edu");
    const userA = await seedUser(t, "del-a@college.edu");
    const userB = await seedUser(t, "del-b@college.edu");
    const orderForB = await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId: client,
        freelancerId: userB,
        title: "Landing page",
        description: "Build a landing page",
        price: 1000,
        deliveryTime: 3,
        status: "active",
      })
    );
    const orderForA = await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId: client,
        freelancerId: userA,
        title: "Landing page",
        description: "Build a landing page",
        price: 1000,
        deliveryTime: 3,
        status: "active",
      })
    );
    const file = await uploadFor(t, userA, "gig_image");

    await expect(
      asUser(t, userB).mutation(api.projects.submitDelivery, {
        orderId: orderForB,
        message: "Delivered with someone else's file.",
        attachment: file,
      })
    ).rejects.toThrow(/do not own/i);

    await asUser(t, userA).mutation(api.projects.submitDelivery, {
      orderId: orderForA,
      message: "Delivered with my own file.",
      attachment: file,
    });
    const order = await t.run((ctx) => ctx.db.get(orderForA));
    expect(order?.deliverables).toEqual([file]);
    await drain(t);
  });

  it("keeps working when a record already holds a legacy file with no uploads row", async () => {
    const t = convexTest(schema, modules);
    const userA = await seedUser(t, "legacy@college.edu");
    const client = await seedUser(t, "legacy-client@college.edu");

    const legacyPicture = await storeFile(t);
    const legacyPortfolio = await storeFile(t);
    const legacyDeliverable = await storeFile(t);

    await seedProfile(t, userA, {
      profilePicture: legacyPicture,
      portfolioItems: [
        {
          id: "old-1",
          title: "Old project",
          description: "Uploaded before ownership existed",
          image: legacyPortfolio,
        },
      ],
    });
    const orderId = await t.run((ctx) =>
      ctx.db.insert("orders", {
        clientId: client,
        freelancerId: userA,
        title: "Legacy order",
        description: "Order with a legacy deliverable",
        price: 1000,
        deliveryTime: 3,
        status: "active",
        deliverables: [legacyDeliverable],
      })
    );

    expect(await uploadRow(t, legacyPicture)).toBeNull();
    expect(await uploadRow(t, legacyPortfolio)).toBeNull();
    expect(await uploadRow(t, legacyDeliverable)).toBeNull();

    // Editing the profile while keeping the same legacy IDs must succeed.
    await asUser(t, userA).mutation(api.profiles.updateProfile, {
      bio: "Updated bio",
      profilePicture: legacyPicture,
      portfolioItems: [
        {
          id: "old-1",
          title: "Old project",
          description: "Still here",
          image: legacyPortfolio,
        },
      ],
    });
    const profile = await t.run((ctx) =>
      ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", userA))
        .unique()
    );
    expect(profile?.bio).toBe("Updated bio");
    expect(profile?.profilePicture).toBe(legacyPicture);

    // Re-submitting the deliverable already on the order must succeed too.
    await asUser(t, userA).mutation(api.projects.submitDelivery, {
      orderId,
      message: "Submitting the same legacy file.",
      attachment: legacyDeliverable,
    });
    await drain(t);
  });
});

describe("uploads backfill", () => {
  it("backfills owners from existing records and lets verification documents win conflicts", async () => {
    const t = convexTest(schema, modules);
    const userA = await seedUser(t, "backfill-a@college.edu");
    const userB = await seedUser(t, "backfill-b@college.edu");

    const kycDoc = await storeFile(t, "application/pdf");
    const picture = await storeFile(t);
    const gigImage = await storeFile(t);
    const deliverable = await storeFile(t);
    const projectFile = await storeFile(t);
    const chatFile = await storeFile(t);

    await t.run(async (ctx) => {
      await ctx.db.insert("verificationRequests", {
        userId: userA,
        collegeEmail: "backfill-a@college.edu",
        collegeName: "Test College",
        studentId: kycDoc,
        status: "pending",
      });
      // User B references the same KYC file on their profile.
      await ctx.db.insert("profiles", {
        userId: userB,
        userType: "freelancer",
        firstName: "B",
        lastName: "User",
        isVerified: false,
        totalReviews: 0,
        profilePicture: kycDoc,
        portfolioItems: [
          { id: "p1", title: "T", description: "D", image: picture },
        ],
      });
      await ctx.db.insert("gigs", {
        freelancerId: userA,
        title: "Backfill gig",
        description: "Gig description long enough for the schema only.",
        category: "web",
        tags: [],
        basePrice: 500,
        deliveryTime: 3,
        images: [gigImage],
        isActive: true,
        totalOrders: 0,
      });
      await ctx.db.insert("orders", {
        clientId: userB,
        freelancerId: userA,
        title: "Backfill order",
        description: "Order description",
        price: 500,
        deliveryTime: 3,
        status: "completed",
        deliverables: [deliverable],
      });
      await ctx.db.insert("projectRequests", {
        clientId: userB,
        title: "Backfill project",
        description: "Project description",
        category: "web",
        deadline: Date.now() + 1000,
        skills: [],
        attachments: [projectFile],
        status: "open",
        proposalCount: 0,
      });
      const conversationId = await ctx.db.insert("conversations", {
        clientId: userB,
        freelancerId: userA,
        participant1Id: userB,
        participant2Id: userA,
        updatedAt: Date.now(),
      });
      await ctx.db.insert("messages", {
        conversationId,
        senderId: userB,
        text: "message",
        createdAt: Date.now(),
        seen: false,
        attachment: chatFile,
      });
    });

    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    await t.mutation(internal.uploads.backfillUploads, { batchSize: 2 });
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      await t.finishInProgressScheduledFunctions();
    }

    expect((await uploadRow(t, kycDoc))?.ownerId).toBe(userA);
    expect((await uploadRow(t, kycDoc))?.category).toBe("verification_doc");
    expect((await uploadRow(t, picture))?.ownerId).toBe(userB);
    expect((await uploadRow(t, gigImage))?.ownerId).toBe(userA);
    expect((await uploadRow(t, deliverable))?.ownerId).toBe(userA);
    expect((await uploadRow(t, projectFile))?.ownerId).toBe(userB);
    expect((await uploadRow(t, chatFile))?.ownerId).toBe(userB);

    expect(warn).toHaveBeenCalled();
    warn.mockRestore();

    // Running the backfill again creates no duplicate rows.
    await t.mutation(internal.uploads.backfillUploads, { batchSize: 2 });
    for (let i = 0; i < 20; i++) {
      await new Promise((resolve) => setTimeout(resolve, 10));
      await t.finishInProgressScheduledFunctions();
    }
    const rows = await t.run((ctx) => ctx.db.query("uploads").collect());
    const ids = rows.map((row) => row.storageId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(rows).toHaveLength(6);
  });
});
