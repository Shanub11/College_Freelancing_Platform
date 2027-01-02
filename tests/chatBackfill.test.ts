import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api, internal } from "../convex/_generated/api";

/**
 * Backfill for chat history written before messages were encrypted at rest.
 *
 * A pre-existing plaintext row must become `enc:` ciphertext with no plaintext
 * left in the stored record, both participants must still read the original
 * text through the normal readers, the conversation preview must be encrypted
 * too, and a second run must change nothing.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

const FIRST = "Legacy message: the deadline is Friday. 🙏";
const SECOND = "Legacy reply: payment will be released on delivery.";

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

async function seedConversation(
  t: Harness,
  clientId: any,
  freelancerId: any,
  lastMessage?: string
) {
  return await t.run((ctx) =>
    ctx.db.insert("conversations", {
      clientId,
      freelancerId,
      participant1Id: clientId,
      participant2Id: freelancerId,
      lastMessage,
      updatedAt: Date.now(),
      clientUnreadCount: 0,
      freelancerUnreadCount: 0,
    })
  );
}

/** Inserts a row the way the pre-encryption send path wrote it. */
async function seedLegacyMessage(
  t: Harness,
  conversationId: any,
  senderId: any,
  text: string,
  extra: { isEncrypted?: boolean; createdAt?: number } = {}
) {
  return await t.run((ctx) =>
    ctx.db.insert("messages", {
      conversationId,
      senderId,
      text,
      createdAt: extra.createdAt ?? Date.now(),
      seen: false,
      isEncrypted: extra.isEncrypted,
    })
  );
}

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|test-session` });
}

async function rawMessages(t: Harness, conversationId: any) {
  return await t.run((ctx) =>
    ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
      .collect()
  );
}

describe("chat encryption backfill", () => {
  it("converts legacy plaintext rows and previews, and readers keep working", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "backfill-client@college.edu");
    const freelancerId = await seedUser(t, "backfill-freelancer@college.edu");
    const conversationId = await seedConversation(
      t,
      clientId,
      freelancerId,
      SECOND
    );
    await seedLegacyMessage(t, conversationId, clientId, FIRST, {
      createdAt: Date.now(),
    });
    // Older rows carried the flag as `false`.
    await seedLegacyMessage(t, conversationId, freelancerId, SECOND, {
      isEncrypted: false,
      createdAt: Date.now() + 1,
    });

    const firstRun = await t.mutation(
      internal.chatBackfill.encryptExistingMessages,
      {}
    );
    expect(firstRun.encrypted).toBe(2);
    expect(firstRun.scanned).toBe(2);
    expect(firstRun.isDone).toBe(true);

    const stored = await rawMessages(t, conversationId);
    expect(stored).toHaveLength(2);
    for (const row of stored) {
      expect(row.isEncrypted).toBe(true);
      expect(row.text.startsWith("enc:")).toBe(true);
      // Nothing readable survives in the stored record.
      expect(row.text).not.toContain("Legacy");
      expect(row.text).not.toContain("deadline");
      expect(row.text).not.toContain("payment");
      expect(JSON.stringify(row)).not.toContain("Friday");
    }

    // The preview is plaintext until the preview backfill runs.
    const beforePreviews = await t.run((ctx) => ctx.db.get(conversationId));
    expect(beforePreviews!.lastMessage).toBe(SECOND);

    const previewRun = await t.mutation(
      internal.chatBackfill.encryptConversationPreviews,
      {}
    );
    expect(previewRun.encrypted).toBe(1);
    expect(previewRun.isDone).toBe(true);

    const afterPreviews = await t.run((ctx) => ctx.db.get(conversationId));
    expect(afterPreviews!.lastMessage!.startsWith("enc:")).toBe(true);
    expect(afterPreviews!.lastMessage).not.toContain("payment");
    expect(JSON.stringify(afterPreviews)).not.toContain("released");

    // Both participants read their history in plaintext through the reader.
    const forClient = await asUser(t, clientId).query(api.chat.getMessages, {
      conversationId,
      paginationOpts: { numItems: 50, cursor: null },
    });
    // Pages are newest first; the UI reverses them to read oldest to newest.
    expect(forClient.page.map((message) => message.text).reverse()).toEqual([
      FIRST,
      SECOND,
    ]);

    const forFreelancer = await asUser(t, freelancerId).query(
      api.chat.getMessages,
      { conversationId, paginationOpts: { numItems: 50, cursor: null } }
    );
    expect(
      forFreelancer.page.map((message) => message.text).reverse()
    ).toEqual([FIRST, SECOND]);

    // The conversation list decrypts the preview.
    const page = await asUser(t, freelancerId).query(api.chat.getConversations, {
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(page.page).toHaveLength(1);
    expect(page.page[0].lastMessage).toBe(SECOND);

    // A second run is a no-op: same counts, byte-identical stored values.
    const secondRun = await t.mutation(
      internal.chatBackfill.encryptExistingMessages,
      {}
    );
    expect(secondRun.encrypted).toBe(0);
    expect(secondRun.alreadyEncrypted).toBe(2);

    const secondPreviewRun = await t.mutation(
      internal.chatBackfill.encryptConversationPreviews,
      {}
    );
    expect(secondPreviewRun.encrypted).toBe(0);
    expect(secondPreviewRun.alreadyEncrypted).toBe(1);

    const afterSecondRun = await rawMessages(t, conversationId);
    expect(afterSecondRun.map((row) => row.text)).toEqual(
      stored.map((row) => row.text)
    );
    const conversationAfterSecondRun = await t.run((ctx) =>
      ctx.db.get(conversationId)
    );
    expect(conversationAfterSecondRun!.lastMessage).toBe(
      afterPreviews!.lastMessage
    );
  });

  it("leaves messages already stored by the send path byte-for-byte untouched", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "mixed-client@college.edu");
    const freelancerId = await seedUser(t, "mixed-freelancer@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);

    await asUser(t, clientId).mutation(api.chat.sendMessage, {
      conversationId,
      text: "Written after encryption shipped.",
    });
    await seedLegacyMessage(t, conversationId, freelancerId, FIRST, {
      createdAt: Date.now() + 1,
    });

    const before = await rawMessages(t, conversationId);
    const encryptedRow = before.find(
      (row) => row.text === before[0].text && row.isEncrypted === true
    )!;
    expect(encryptedRow.text.startsWith("enc:")).toBe(true);

    const run = await t.mutation(
      internal.chatBackfill.encryptExistingMessages,
      {}
    );
    expect(run.encrypted).toBe(1);
    expect(run.alreadyEncrypted).toBe(1);

    const after = await rawMessages(t, conversationId);
    const stillEncrypted = after.find((row) => row._id === encryptedRow._id)!;
    // No re-encryption: a fresh IV would change the stored value.
    expect(stillEncrypted.text).toBe(encryptedRow.text);

    const all = await asUser(t, freelancerId).query(api.chat.getMessages, {
      conversationId,
      paginationOpts: { numItems: 50, cursor: null },
    });
    expect(all.page.map((message) => message.text).reverse()).toEqual([
      "Written after encryption shipped.",
      FIRST,
    ]);
  });

  it("encrypts legacy plaintext that begins with the enc: prefix", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "prefix-client@college.edu");
    const freelancerId = await seedUser(t, "prefix-freelancer@college.edu");

    // Plaintext is free-form: it may start with "enc:", and it may even look
    // shaped like the wire format without being valid ciphertext.
    const plainPrefixed = "enc: see the attached brief before Friday";
    const hexShaped = "enc:abcd:ef01:deadbeef";
    const conversationId = await seedConversation(
      t,
      clientId,
      freelancerId,
      plainPrefixed
    );
    await seedLegacyMessage(t, conversationId, clientId, plainPrefixed);
    await seedLegacyMessage(t, conversationId, freelancerId, hexShaped, {
      createdAt: Date.now() + 1,
    });

    const run = await t.mutation(
      internal.chatBackfill.encryptExistingMessages,
      {}
    );
    expect(run.scanned).toBe(2);
    expect(run.encrypted).toBe(2);
    expect(run.alreadyEncrypted).toBe(0);

    const stored = await rawMessages(t, conversationId);
    expect(stored).toHaveLength(2);
    for (const row of stored) {
      expect(row.isEncrypted).toBe(true);
      expect(row.text.startsWith("enc:")).toBe(true);
      expect(row.text).not.toBe(plainPrefixed);
      expect(row.text).not.toBe(hexShaped);
      expect(JSON.stringify(row)).not.toContain("attached");
      expect(JSON.stringify(row)).not.toContain("deadbeef");
    }

    const previewRun = await t.mutation(
      internal.chatBackfill.encryptConversationPreviews,
      {}
    );
    expect(previewRun.encrypted).toBe(1);

    // Both readers show the original text, not the undecryptable placeholder.
    const forClient = await asUser(t, clientId).query(api.chat.getMessages, {
      conversationId,
      paginationOpts: { numItems: 50, cursor: null },
    });
    expect(forClient.page.map((message) => message.text).reverse()).toEqual([
      plainPrefixed,
      hexShaped,
    ]);

    const list = await asUser(t, freelancerId).query(api.chat.getConversations, {
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(list.page[0].lastMessage).toBe(plainPrefixed);

    // Rows are now real ciphertext, so a second run is a no-op.
    const secondRun = await t.mutation(
      internal.chatBackfill.encryptExistingMessages,
      {}
    );
    expect(secondRun.encrypted).toBe(0);
    expect(secondRun.alreadyEncrypted).toBe(2);

    const after = await rawMessages(t, conversationId);
    expect(after.map((row) => row.text)).toEqual(stored.map((row) => row.text));
  });

  it("walks the table in batches with the returned cursor", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "batch-client@college.edu");
    const freelancerId = await seedUser(t, "batch-freelancer@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);

    const texts = Array.from({ length: 5 }, (_, index) => `Legacy message ${index}`);
    for (const [index, text] of texts.entries()) {
      await seedLegacyMessage(t, conversationId, clientId, text, {
        createdAt: Date.now() + index,
      });
    }

    let cursor: string | null = null;
    let encryptedTotal = 0;
    let runs = 0;
    for (;;) {
      const page = await t.mutation(internal.chatBackfill.encryptExistingMessages, {
        cursor,
        limit: 2,
      });
      encryptedTotal += page.encrypted;
      runs++;
      if (page.isDone) break;
      expect(page.continueCursor).not.toBe("");
      cursor = page.continueCursor;
      // Guard against a cursor that never advances.
      expect(runs).toBeLessThan(10);
    }

    expect(encryptedTotal).toBe(5);
    expect(runs).toBe(3);

    const stored = await rawMessages(t, conversationId);
    expect(stored.every((row) => row.text.startsWith("enc:"))).toBe(true);

    const read = await asUser(t, clientId).query(api.chat.getMessages, {
      conversationId,
      paginationOpts: { numItems: 50, cursor: null },
    });
    expect(read.page.map((message) => message.text).reverse()).toEqual(texts);
  });

  it("fails atomically when the key is missing, leaving every row plaintext", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "nokey-backfill@college.edu");
    const freelancerId = await seedUser(t, "nokey-backfill-2@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);
    await seedLegacyMessage(t, conversationId, clientId, FIRST);
    await seedLegacyMessage(t, conversationId, freelancerId, SECOND, {
      createdAt: Date.now() + 1,
    });

    const key = process.env.MESSAGE_ENCRYPTION_KEY;
    delete process.env.MESSAGE_ENCRYPTION_KEY;
    try {
      await expect(
        t.mutation(internal.chatBackfill.encryptExistingMessages, {})
      ).rejects.toThrow(/MESSAGE_ENCRYPTION_KEY/);
    } finally {
      process.env.MESSAGE_ENCRYPTION_KEY = key;
    }

    // Nothing was half-written by the failed batch.
    const stored = await rawMessages(t, conversationId);
    expect(stored.map((row) => row.text)).toEqual([FIRST, SECOND]);
    expect(stored.every((row) => row.isEncrypted !== true)).toBe(true);
  });
});
