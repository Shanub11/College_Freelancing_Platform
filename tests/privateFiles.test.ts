import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
import {
  FILE_ACCESS_TTL_MS,
  signedFileUrl,
  verifyFileSignature,
} from "../convex/lib/fileAccess";

/**
 * KYC documents and chat attachments must not be reachable through a permanent
 * `storage.getUrl()` link. Only signed, short-lived `/files` links are handed
 * out, and only after the caller's access has been checked (conversation
 * participant / admin). Rejected verification documents are deleted.
 */

const modules = import.meta.glob("../convex/**/*.ts");
const originalBrevoKey = process.env.BREVO_API_KEY;
const originalSiteUrl = process.env.CONVEX_SITE_URL;
const SITE = "https://test-deployment.convex.site";

beforeEach(() => {
  delete process.env.BREVO_API_KEY;
  process.env.CONVEX_SITE_URL = SITE;
});
afterEach(() => {
  if (originalBrevoKey !== undefined) process.env.BREVO_API_KEY = originalBrevoKey;
  if (originalSiteUrl !== undefined) {
    process.env.CONVEX_SITE_URL = originalSiteUrl;
  } else {
    delete process.env.CONVEX_SITE_URL;
  }
  vi.restoreAllMocks();
});

type Harness = ReturnType<typeof convexTest>;

async function drain(t: Harness) {
  for (let i = 0; i < 2; i++) {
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
      userType: "client",
      firstName: "Test",
      lastName: "User",
      isVerified: false,
      totalReviews: 0,
      ...overrides,
    })
  );
}

async function seedAdmin(t: Harness, email: string) {
  const userId = await seedUser(t, email);
  await seedProfile(t, userId, { userType: "admin", isAdmin: true });
  return userId;
}

async function storeFile(t: Harness, type = "image/png") {
  return await t.run((ctx) => ctx.storage.store(new Blob(["file-bytes"], { type })));
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|files-session` });
}

function parseFileUrl(url: string) {
  const parsed = new URL(url);
  return {
    origin: parsed.origin,
    pathname: parsed.pathname,
    search: parsed.search,
    id: parsed.searchParams.get("id")!,
    exp: Number(parsed.searchParams.get("exp")),
    sig: parsed.searchParams.get("sig")!,
  };
}

describe("private file access", () => {
  it("signs short-lived links and rejects expired or tampered ones", async () => {
    const storageId = "kg2abcdef0123456789";

    const url = await signedFileUrl(storageId);
    const parts = parseFileUrl(url);
    expect(parts.origin).toBe(SITE);
    expect(parts.pathname).toBe("/files");
    expect(parts.id).toBe(storageId);
    expect(parts.exp).toBeGreaterThan(Date.now());
    expect(parts.exp).toBeLessThanOrEqual(Date.now() + FILE_ACCESS_TTL_MS + 60_000);
    await expect(
      verifyFileSignature(parts.id, parts.exp, parts.sig)
    ).resolves.toBe(true);

    // A signature for another storage id does not open this one.
    await expect(
      verifyFileSignature("kg2differentid", parts.exp, parts.sig)
    ).resolves.toBe(false);

    // Any edit to the signature invalidates it.
    const tampered = parts.sig.slice(0, -1) + (parts.sig.endsWith("0") ? "1" : "0");
    await expect(
      verifyFileSignature(parts.id, parts.exp, tampered)
    ).resolves.toBe(false);

    // Past its expiry the same link dies even though the signature is valid.
    const expiredUrl = await signedFileUrl(
      storageId,
      Date.now() - 2 * FILE_ACCESS_TTL_MS
    );
    const expired = parseFileUrl(expiredUrl);
    await expect(
      verifyFileSignature(expired.id, expired.exp, expired.sig)
    ).resolves.toBe(false);
  });

  it("gives chat attachment links only to conversation participants", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "chat-client@college.edu");
    const freelancerId = await seedUser(t, "chat-freelancer@college.edu");
    const strangerId = await seedUser(t, "chat-stranger@college.edu");

    const conversationId = await t.run((ctx) =>
      ctx.db.insert("conversations", {
        clientId,
        freelancerId,
        participant1Id: clientId,
        participant2Id: freelancerId,
        lastMessage: "see attached",
        updatedAt: Date.now(),
        clientUnreadCount: 0,
        freelancerUnreadCount: 0,
      })
    );
    const storageId = await storeFile(t);
    await t.run((ctx) =>
      ctx.db.insert("messages", {
        conversationId,
        senderId: freelancerId,
        text: "Here is the draft.",
        attachment: storageId,
        createdAt: Date.now(),
        seen: false,
      })
    );

    const messages = await asUser(t, clientId).query(api.chat.getMessages, {
      conversationId,
      paginationOpts: { numItems: 50, cursor: null },
    });
    expect(messages.page).toHaveLength(1);
    const attachmentUrl: string = messages.page[0].attachmentUrl!;
    const parts = parseFileUrl(attachmentUrl);
    expect(parts.origin).toBe(SITE);
    expect(parts.id).toBe(storageId);
    // Never the permanent storage URL.
    expect(attachmentUrl).not.toContain("/api/storage");
    await expect(
      verifyFileSignature(parts.id, parts.exp, parts.sig)
    ).resolves.toBe(true);

    // The other participant gets the same kind of signed link…
    const other = await asUser(t, freelancerId).query(api.chat.getMessages, {
      conversationId,
      paginationOpts: { numItems: 50, cursor: null },
    });
    const otherParts = parseFileUrl(other.page[0].attachmentUrl!);
    await expect(
      verifyFileSignature(otherParts.id, otherParts.exp, otherParts.sig)
    ).resolves.toBe(true);

    // …while a non-participant sees no messages and therefore no link.
    const denied = await asUser(t, strangerId).query(api.chat.getMessages, {
      conversationId,
      paginationOpts: { numItems: 50, cursor: null },
    });
    expect(denied.page).toEqual([]);
    expect(denied.isDone).toBe(true);
  });

  it("gives verification document links only to admins, signed and short-lived", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "kyc-admin@college.edu");
    const applicantId = await seedUser(t, "kyc-applicant@college.edu");
    await seedProfile(t, applicantId);

    const studentId = await storeFile(t);
    const govtId = await storeFile(t, "application/pdf");
    await t.run((ctx) =>
      ctx.db.insert("verificationRequests", {
        userId: applicantId,
        collegeEmail: "kyc-applicant@college.edu",
        collegeName: "Test College",
        studentId,
        govtId,
        status: "pending",
      })
    );

    const pending = await asUser(t, adminId).query(
      api.profiles.getPendingVerifications
    );
    expect(pending).toHaveLength(1);
    for (const [url, expectedId] of [
      [pending[0].studentIdUrl!, studentId],
      [pending[0].govtIdUrl!, govtId],
    ] as const) {
      const parts = parseFileUrl(url);
      expect(parts.pathname).toBe("/files");
      expect(parts.id).toBe(expectedId);
      await expect(
        verifyFileSignature(parts.id, parts.exp, parts.sig)
      ).resolves.toBe(true);
    }

    await expect(
      asUser(t, applicantId).query(api.profiles.getPendingVerifications)
    ).rejects.toThrow(/authorized/i);
  });

  it("serves a valid link's bytes with private, non-sniffable headers", async () => {
    const t = convexTest(schema, modules);
    const storageId = await storeFile(t, "image/png");

    const url = await signedFileUrl(storageId);
    const parts = parseFileUrl(url);
    const response = await t.fetch(`${parts.pathname}${parts.search}`, {
      method: "GET",
    });

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.text()).toBe("file-bytes");
  });

  it("rejects missing, wrong-id, tampered and expired links without leaking bytes", async () => {
    const t = convexTest(schema, modules);
    const storageId = await storeFile(t);
    const otherStorageId = await storeFile(t);

    const valid = parseFileUrl(await signedFileUrl(storageId));
    const other = parseFileUrl(await signedFileUrl(otherStorageId));
    const tamperedSig =
      valid.sig.slice(0, -1) + (valid.sig.endsWith("0") ? "1" : "0");
    const expired = parseFileUrl(
      await signedFileUrl(storageId, Date.now() - 2 * FILE_ACCESS_TTL_MS)
    );

    const attempts: Array<{ label: string; query: string }> = [
      {
        label: "missing signature",
        query: `?id=${valid.id}&exp=${valid.exp}`,
      },
      {
        label: "signature for a different storage id",
        query: `?id=${valid.id}&exp=${other.exp}&sig=${other.sig}`,
      },
      {
        label: "one-character tamper",
        query: `?id=${valid.id}&exp=${valid.exp}&sig=${tamperedSig}`,
      },
      {
        label: "expired but correctly signed",
        query: `?id=${expired.id}&exp=${expired.exp}&sig=${expired.sig}`,
      },
    ];

    for (const attempt of attempts) {
      const response = await t.fetch(`/files${attempt.query}`, { method: "GET" });
      expect(response.status, attempt.label).toBe(403);
      const body = await response.text();
      expect(body, attempt.label).toBe("Forbidden");
      expect(body, attempt.label).not.toContain("file-bytes");
    }
  });

  it("does not serve a signed link to a storage object that was deleted", async () => {
    const t = convexTest(schema, modules);
    const storageId = await storeFile(t);
    // Sign while the object exists, then delete it (as rejection cleanup does).
    const parts = parseFileUrl(await signedFileUrl(storageId));
    await t.run((ctx) => ctx.storage.delete(storageId));

    const response = await t.fetch(`${parts.pathname}${parts.search}`, {
      method: "GET",
    });

    expect(response.status).not.toBe(200);
    expect(response.status).toBe(404);
    expect(await response.text()).not.toContain("file-bytes");
  });

  it("deletes rejected verification documents and refuses a second rejection", async () => {
    const t = convexTest(schema, modules);
    const adminId = await seedAdmin(t, "reject-admin@college.edu");
    const applicantId = await seedUser(t, "reject-applicant@college.edu");
    await seedProfile(t, applicantId);

    const studentId = await storeFile(t);
    const govtId = await storeFile(t, "application/pdf");
    const requestId = await t.run((ctx) =>
      ctx.db.insert("verificationRequests", {
        userId: applicantId,
        collegeEmail: "reject-applicant@college.edu",
        collegeName: "Test College",
        studentId,
        govtId,
        status: "pending",
      })
    );

    // The link an admin could have opened right now…
    const beforeReview = await asUser(t, adminId).query(
      api.profiles.getPendingVerifications
    );
    const studentLink = parseFileUrl(beforeReview[0].studentIdUrl!);
    expect(
      (await t.fetch(`${studentLink.pathname}${studentLink.search}`)).status
    ).toBe(200);

    // A non-admin cannot reject, so the documents stay.
    await expect(
      asUser(t, applicantId).mutation(api.profiles.rejectVerification, {
        requestId,
        adminNotes: "Self-reject attempt.",
      })
    ).rejects.toThrow(/authorized/i);
    expect(await t.run((ctx) => ctx.db.system.get(studentId))).not.toBeNull();

    await asUser(t, adminId).mutation(api.profiles.rejectVerification, {
      requestId,
      adminNotes: "Document is unreadable.",
    });
    await drain(t);

    const rejected = await t.run((ctx) => ctx.db.get(requestId));
    expect(rejected!.status).toBe("rejected");
    expect(rejected!.studentId).toBeUndefined();
    expect(rejected!.govtId).toBeUndefined();
    // Both uploads are gone from storage, not just unreferenced.
    expect(await t.run((ctx) => ctx.db.system.get(studentId))).toBeNull();
    expect(await t.run((ctx) => ctx.db.system.get(govtId))).toBeNull();

    // …no longer opens the deleted document, even though it was a valid link.
    const afterReview = await t.fetch(
      `${studentLink.pathname}${studentLink.search}`
    );
    expect(afterReview.status).toBe(404);
    expect(await afterReview.text()).not.toContain("file-bytes");

    const notes = await t.run((ctx) =>
      ctx.db
        .query("notifications")
        .withIndex("by_user", (q) => q.eq("userId", applicantId))
        .collect()
    );
    expect(notes.some((row) => row.type === "verification_decision")).toBe(true);

    await expect(
      asUser(t, adminId).mutation(api.profiles.rejectVerification, {
        requestId,
        adminNotes: "Rejecting again.",
      })
    ).rejects.toThrow(/already been reviewed/i);
  });
});
