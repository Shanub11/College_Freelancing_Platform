import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * Piece 11: list queries scale.
 *
 * - Gigs and projects paginate on the server, newest first, with filters
 *   applied before pagination.
 * - Chat loads the newest 50 messages and can load older pages.
 * - Notifications are capped at 50 and mark-all clears every batch.
 * - Public profile slugs use an index and new slugs stay unique.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

const page = (numItems = 20, cursor: string | null = null) => ({
  paginationOpts: { numItems, cursor },
});

/**
 * Scheduled functions start on a real timer in convex-test. Repeatedly wait
 * for in-progress jobs to finish so chained batch mutations complete inside
 * the test instead of writing after the test has ended.
 */
async function drain(t: Harness) {
  for (let i = 0; i < 5; i++) {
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
      ...overrides,
    })
  );
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|piece11-session` });
}

async function seedGig(
  t: Harness,
  freelancerId: any,
  overrides: Record<string, unknown> = {}
) {
  return await t.run((ctx) =>
    ctx.db.insert("gigs", {
      freelancerId,
      title: "A regular gig",
      description: "A gig description long enough for the schema checks.",
      category: "Design",
      tags: [],
      basePrice: 1000,
      deliveryTime: 3,
      images: [],
      isActive: true,
      totalOrders: 0,
      averageRating: 2,
      ...overrides,
    })
  );
}

async function seedProject(
  t: Harness,
  clientId: any,
  overrides: Record<string, unknown> = {}
) {
  return await t.run((ctx) =>
    ctx.db.insert("projectRequests", {
      clientId,
      title: "A project",
      description: "A project description long enough for the schema checks.",
      category: "Web",
      deadline: Date.now() + 86_400_000,
      skills: [],
      status: "open",
      proposalCount: 0,
      ...overrides,
    })
  );
}

describe("gig browsing pagination and server-side filters", () => {
  it("returns the newest gigs first and finds a filtered gig outside the first page", async () => {
    const t = convexTest(schema, modules);
    const freelancerId = await seedUser(t, "gigs-freelancer@college.edu");
    await seedProfile(t, freelancerId);

    // Oldest gig: the only one that matches the expensive + high-rating filter.
    await seedGig(t, freelancerId, {
      title: "Rare premium design gig",
      basePrice: 4200,
      averageRating: 4.8,
    });

    for (let i = 1; i <= 24; i++) {
      await seedGig(t, freelancerId, {
        title: `Gig ${i}`,
        basePrice: 1000 + i * 100,
        averageRating: 2,
      });
    }

    // Newest gig, but in another category.
    await seedGig(t, freelancerId, {
      title: "Newest marketing gig",
      category: "Marketing",
      basePrice: 999,
      averageRating: 2,
    });

    const firstPage = await t.query(api.gigs.getGigs, page(20));
    expect(firstPage.page).toHaveLength(20);
    expect(firstPage.isDone).toBe(false);
    expect(firstPage.page[0].title).toBe("Newest marketing gig");

    // Load more reaches the remaining rows, including the oldest matching gig.
    const secondPage = await t.query(
      api.gigs.getGigs,
      page(20, firstPage.continueCursor)
    );
    expect(secondPage.page).toHaveLength(6);
    expect(secondPage.isDone).toBe(true);
    expect(secondPage.page.some((gig) => gig.title === "Rare premium design gig")).toBe(
      true
    );

    // Category filter runs on the server.
    const designPages = await t.query(api.gigs.getGigs, {
      ...page(20),
      category: "Design",
    });
    expect(designPages.page.every((gig) => gig.category === "Design")).toBe(true);
    expect(designPages.page.some((gig) => gig.title === "Newest marketing gig")).toBe(
      false
    );

    // Price range finds the matching gig even though it is not in page one of
    // the unfiltered list. Price-filtered results are ordered lowest first.
    const priceFiltered = await t.query(api.gigs.getGigs, {
      ...page(20),
      category: "Design",
      minPrice: 4000,
      maxPrice: 4500,
    });
    expect(priceFiltered.page.map((gig) => gig.title)).toEqual([
      "Rare premium design gig",
    ]);

    const lowToHigh = await t.query(api.gigs.getGigs, {
      ...page(5),
      category: "Design",
      minPrice: 500,
    });
    const prices = lowToHigh.page.map((gig) => gig.basePrice);
    expect(prices).toEqual([...prices].sort((a, b) => a - b));
    expect(prices[0]).toBe(1100);

    // Rating filter also runs on the server and finds the old matching gig.
    const ratingFiltered = await t.query(api.gigs.getGigs, {
      ...page(20),
      category: "Design",
      minRating: 4.5,
    });
    expect(ratingFiltered.page.map((gig) => gig.title)).toEqual([
      "Rare premium design gig",
    ]);
  });

  it("paginates search results with the same server-side filters", async () => {
    const t = convexTest(schema, modules);
    const freelancerId = await seedUser(t, "gigs-search@college.edu");
    await seedProfile(t, freelancerId);

    for (let i = 0; i < 24; i++) {
      await seedGig(t, freelancerId, {
        title: `Gig search item ${i}`,
        basePrice: 1000,
        averageRating: 2,
      });
    }
    await seedGig(t, freelancerId, {
      title: "Gig search premium item",
      basePrice: 4900,
      averageRating: 4.9,
    });

    const firstPage = await t.query(api.gigs.getGigs, {
      ...page(20),
      search: "Gig",
    });
    expect(firstPage.page).toHaveLength(20);
    expect(firstPage.isDone).toBe(false);

    const secondPage = await t.query(api.gigs.getGigs, {
      ...page(20, firstPage.continueCursor),
      search: "Gig",
    });
    expect(secondPage.page.length).toBe(5);

    const filtered = await t.query(api.gigs.getGigs, {
      ...page(20),
      search: "Gig",
      minPrice: 4500,
      maxPrice: 5000,
      minRating: 4.5,
    });
    expect(filtered.page.map((gig) => gig.title)).toEqual([
      "Gig search premium item",
    ]);
  });
  it("returns only active gigs when browsing a category", async () => {
    const t = convexTest(schema, modules);
    const freelancerId = await seedUser(t, "gigs-category@college.edu");
    await seedProfile(t, freelancerId);

    await seedGig(t, freelancerId, { title: "Active design gig", category: "Design" });
    await seedGig(t, freelancerId, {
      title: "Paused design gig",
      category: "Design",
      isActive: false,
    });
    await seedGig(t, freelancerId, { title: "Active marketing gig", category: "Marketing" });

    const byCategory = await t.query(api.gigs.getGigs, {
      ...page(20),
      category: "Design",
    });
    expect(byCategory.page.map((gig) => gig.title)).toEqual(["Active design gig"]);

    const noCategory = await t.query(api.gigs.getGigs, page(20));
    expect(noCategory.page.map((gig) => gig.title).sort()).toEqual([
      "Active design gig",
      "Active marketing gig",
    ]);
  });

  it("never exposes private freelancer profile fields in gig results", async () => {
    const t = convexTest(schema, modules);
    const freelancerId = await seedUser(t, "gigs-private@college.edu");
    await seedProfile(t, freelancerId, {
      collegeEmail: "private@college.edu",
      razorpayAccountId: "acc_private",
      razorpayStakeholderId: "sth_private",
      bankIfsc: "HDFC0000001",
      bankAccountLast4: "4321",
      studentId: undefined,
      isAdmin: true,
      isSuspended: false,
    });
    await seedGig(t, freelancerId, { title: "Public gig" });

    const result = await t.query(api.gigs.getGigs, page(20));
    expect(result.page).toHaveLength(1);
    const freelancer = result.page[0].freelancer as Record<string, unknown>;
    expect(freelancer).not.toBeNull();
    for (const privateField of [
      "collegeEmail",
      "razorpayAccountId",
      "razorpayStakeholderId",
      "bankIfsc",
      "bankAccountLast4",
      "studentId",
      "isAdmin",
      "isSuspended",
      "emailVerified",
      "payoutOnboardingStatus",
    ]) {
      expect(freelancer).not.toHaveProperty(privateField);
    }
  });
});

describe("project browsing pagination", () => {
  it("returns no projects to logged-out users and paginates newest first for signed-in users", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "projects-client@college.edu");
    const viewerId = await seedUser(t, "projects-viewer@college.edu");

    for (let i = 0; i < 25; i++) {
      await seedProject(t, clientId, {
        title: `Project ${i}`,
        category: i < 2 ? "Design" : "Web",
      });
    }
    // Not open, so it must never appear.
    await seedProject(t, clientId, {
      title: "Closed newest project",
      status: "completed",
    });

    const anonymous = await t.query(api.projects.getProjects, page(20));
    expect(anonymous.page).toEqual([]);
    expect(anonymous.isDone).toBe(true);

    const firstPage = await asUser(t, viewerId).query(
      api.projects.getProjects,
      page(20)
    );
    expect(firstPage.page).toHaveLength(20);
    expect(firstPage.isDone).toBe(false);
    expect(firstPage.page[0].title).toBe("Project 24");

    const secondPage = await asUser(t, viewerId).query(
      api.projects.getProjects,
      page(20, firstPage.continueCursor)
    );
    expect(secondPage.page).toHaveLength(5);
    expect(secondPage.isDone).toBe(true);
    expect(secondPage.page.some((project) => project.title === "Project 0")).toBe(
      true
    );

    const design = await asUser(t, viewerId).query(api.projects.getProjects, {
      ...page(20),
      category: "Design",
    });
    expect(design.page).toHaveLength(2);
    expect(design.page.every((project) => project.category === "Design")).toBe(
      true
    );
    expect(design.page[0].title).toBe("Project 1");
  });

  it("paginates project search results and keeps logged-out callers empty", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "projects-search@college.edu");
    const viewerId = await seedUser(t, "projects-search-viewer@college.edu");

    for (let i = 0; i < 22; i++) {
      await seedProject(t, clientId, { title: `React dashboard ${i}` });
    }

    const anonymous = await t.query(api.projects.searchProjects, {
      ...page(20),
      searchTerm: "React",
    });
    expect(anonymous.page).toEqual([]);

    const firstPage = await asUser(t, viewerId).query(
      api.projects.searchProjects,
      { ...page(20), searchTerm: "React" }
    );
    expect(firstPage.page).toHaveLength(20);
    expect(firstPage.isDone).toBe(false);

    const secondPage = await asUser(t, viewerId).query(
      api.projects.searchProjects,
      {
        ...page(20, firstPage.continueCursor),
        searchTerm: "React",
      }
    );
    expect(secondPage.page).toHaveLength(2);
    expect(secondPage.isDone).toBe(true);
  });
});

describe("chat message pagination and seen batching", () => {
  async function seedConversation(t: Harness, clientId: any, freelancerId: any) {
    return await t.run((ctx) =>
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
  }

  it("loads the newest 50 messages, then older pages, and still refuses strangers", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "chat-page-client@college.edu");
    const freelancerId = await seedUser(t, "chat-page-freelancer@college.edu");
    const strangerId = await seedUser(t, "chat-page-stranger@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);

    await t.run(async (ctx) => {
      for (let i = 0; i < 60; i++) {
        await ctx.db.insert("messages", {
          conversationId,
          senderId: i % 2 === 0 ? clientId : freelancerId,
          text: `Message ${i}`,
          createdAt: Date.now() + i,
          seen: false,
        });
      }
    });

    const newest = await asUser(t, clientId).query(api.chat.getMessages, {
      conversationId,
      ...page(50),
    });
    expect(newest.page).toHaveLength(50);
    expect(newest.isDone).toBe(false);
    // Backend pages are newest first; the UI reverses them for display.
    expect(newest.page[0].text).toBe("Message 59");

    const older = await asUser(t, clientId).query(api.chat.getMessages, {
      conversationId,
      ...page(50, newest.continueCursor),
    });
    expect(older.page).toHaveLength(10);
    expect(older.isDone).toBe(true);
    expect(older.page[older.page.length - 1].text).toBe("Message 0");

    const stranger = await asUser(t, strangerId).query(api.chat.getMessages, {
      conversationId,
      ...page(50),
    });
    expect(stranger.page).toEqual([]);
    expect(stranger.isDone).toBe(true);
  });

  it("marks more than 200 unseen messages as read without an unbounded collect", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "seen-client@college.edu");
    const freelancerId = await seedUser(t, "seen-freelancer@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);

    await t.run(async (ctx) => {
      for (let i = 0; i < 230; i++) {
        await ctx.db.insert("messages", {
          conversationId,
          senderId: freelancerId,
          text: `Unread ${i}`,
          createdAt: Date.now() + i,
          seen: false,
        });
      }
    });

    await asUser(t, clientId).mutation(api.chat.markAsRead, { conversationId });

    // The unread counter clears immediately; the seen flags continue in
    // scheduled batches until every unseen message is processed.
    const conversation = await t.run((ctx) => ctx.db.get(conversationId));
    expect(conversation!.clientUnreadCount).toBe(0);
    const afterFirstBatch = await t.run((ctx) =>
      ctx.db
        .query("messages")
        .withIndex("by_conversation_and_seen", (q) =>
          q.eq("conversationId", conversationId).eq("seen", false)
        )
        .collect()
    );
    // One mutation clears at most one bounded batch, never all 230 rows.
    expect(afterFirstBatch.length).toBeGreaterThan(0);

    await drain(t);

    const stillUnseen = await t.run((ctx) =>
      ctx.db
        .query("messages")
        .withIndex("by_conversation_and_seen", (q) =>
          q.eq("conversationId", conversationId).eq("seen", false)
        )
        .collect()
    );
    expect(stillUnseen).toHaveLength(0);
  });
});

describe("notification cap and mark all as read", () => {
  it("returns only the newest 50 and clears every unread row in batches", async () => {
    const t = convexTest(schema, modules);
    const userId = await seedUser(t, "notify-cap@college.edu");

    await t.run(async (ctx) => {
      for (let i = 0; i < 220; i++) {
        await ctx.db.insert("notifications", {
          userId,
          type: "test",
          message: `Notification ${i}`,
          isRead: false,
        });
      }
    });

    const notifications = await asUser(t, userId).query(
      api.proposals.getNotifications,
      {}
    );
    expect(notifications).toHaveLength(50);
    expect(notifications[0].message).toBe("Notification 219");
    expect(notifications[49].message).toBe("Notification 170");

    await asUser(t, userId).mutation(api.proposals.markAllAsRead, {});

    // One mutation clears one bounded batch; the rest is scheduled.
    const afterFirstBatch = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_read_status", (q) =>
          q.eq("userId", userId).eq("isRead", false)
        )
        .collect()
    );
    expect(afterFirstBatch.length).toBeGreaterThan(0);

    await drain(t);

    const unread = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_read_status", (q) =>
          q.eq("userId", userId).eq("isRead", false)
        )
        .collect()
    );
    expect(unread).toHaveLength(0);
  });
});

describe("public profile slug lookup and uniqueness", () => {
  it("looks up by slug and keeps freelancer and public checks", async () => {
    const t = convexTest(schema, modules);
    const freelancerId = await seedUser(t, "slug-freelancer@college.edu");
    const clientId = await seedUser(t, "slug-client@college.edu");
    const privateId = await seedUser(t, "slug-private@college.edu");

    await seedProfile(t, freelancerId, {
      firstName: "Public",
      publicSlug: "public-freelancer",
      isPublicProfile: true,
    });
    await seedProfile(t, clientId, {
      userType: "client",
      publicSlug: "client-slug",
      isPublicProfile: true,
    });
    await seedProfile(t, privateId, {
      publicSlug: "private-freelancer",
      isPublicProfile: false,
    });

    const found = await t.query(api.progression.getPublicProfileBySlug, {
      slug: "public-freelancer",
    });
    expect(found?.profile.firstName).toBe("Public");

    expect(
      await t.query(api.progression.getPublicProfileBySlug, {
        slug: "client-slug",
      })
    ).toBeNull();
    expect(
      await t.query(api.progression.getPublicProfileBySlug, {
        slug: "private-freelancer",
      })
    ).toBeNull();
    expect(
      await t.query(api.progression.getPublicProfileBySlug, {
        slug: "missing-slug",
      })
    ).toBeNull();
  });

  it("generates a unique slug when another profile already has the base slug", async () => {
    const t = convexTest(schema, modules);
    const targetUserId = await seedUser(t, "slug-target@college.edu");
    const targetProfileId = await seedProfile(t, targetUserId, {
      firstName: "Same",
      lastName: "Name",
      isPublicProfile: false,
    });

    // Pre-claim the slug the target would normally get from its id suffix.
    const baseCandidate = `same-name-${targetProfileId.toString().slice(-6)}`;
    const otherUserId = await seedUser(t, "slug-other@college.edu");
    await seedProfile(t, otherUserId, {
      firstName: "Other",
      publicSlug: baseCandidate,
      isPublicProfile: true,
    });

    await asUser(t, targetUserId).mutation(
      api.progression.updatePublicProfileSettings,
      { isPublicProfile: true }
    );

    const target = await t.run((ctx) => ctx.db.get(targetProfileId));
    const generatedSlug = target?.publicSlug;
    expect(generatedSlug).toBeTruthy();
    expect(generatedSlug).not.toBe(baseCandidate);
    if (!generatedSlug) throw new Error("Expected a generated slug");

    const lookup = await t.run((ctx) =>
      ctx.db
        .query("profiles")
        .withIndex("by_publicSlug", (q) => q.eq("publicSlug", generatedSlug))
        .collect()
    );
    expect(lookup).toHaveLength(1);
    expect(lookup[0]._id).toBe(targetProfileId);
  });
});
