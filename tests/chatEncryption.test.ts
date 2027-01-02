import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";
import { decrypt as nodeDecrypt } from "../convex/lib/encryption";
import {
  UNDECRYPTABLE_MESSAGE,
  encryptMessage,
} from "../convex/lib/messageCipher";

/**
 * Chat text must be ciphertext at rest. The send path encrypts with the key the
 * app already ships (`MESSAGE_ENCRYPTION_KEY`), and the readers — the transcript
 * query and the conversation list — decrypt back to plaintext for participants.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

const PLAINTEXT = "Here is the brief: pay ₹4,500 on delivery. 🙏";

async function seedUser(t: Harness, email: string) {
  return await t.run((ctx) => ctx.db.insert("users", { email }));
}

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

function asUser(t: Harness, userId: any) {
  return t.withIdentity({ subject: `${userId}|test-session` });
}

async function storedMessages(t: Harness, conversationId: any) {
  return await t.run((ctx) =>
    ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
      .collect()
  );
}

describe("chat messages at rest", () => {
  it("stores ciphertext and returns plaintext to the participants", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "cipher-client@college.edu");
    const freelancerId = await seedUser(t, "cipher-freelancer@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);

    await asUser(t, clientId).mutation(api.chat.sendMessage, {
      conversationId,
      text: PLAINTEXT,
    });

    const [stored] = await storedMessages(t, conversationId);
    expect(stored.isEncrypted).toBe(true);
    expect(stored.text.startsWith("enc:")).toBe(true);
    expect(stored.text).not.toContain("brief");
    expect(stored.text).not.toContain(PLAINTEXT);

    // Both sides of the thread read their own message in plaintext.
    const forClient = await asUser(t, clientId).query(api.chat.getMessages, {
      conversationId,
      paginationOpts: { numItems: 50, cursor: null },
    });
    expect(forClient.page).toHaveLength(1);
    expect(forClient.page[0].text).toBe(PLAINTEXT);

    const forFreelancer = await asUser(t, freelancerId).query(
      api.chat.getMessages,
      { conversationId, paginationOpts: { numItems: 50, cursor: null } }
    );
    expect(forFreelancer.page[0].text).toBe(PLAINTEXT);
  });

  it("encrypts the conversation-list preview and decrypts it for the list", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "preview-client@college.edu");
    const freelancerId = await seedUser(t, "preview-freelancer@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);

    await asUser(t, freelancerId).mutation(api.chat.sendMessage, {
      conversationId,
      text: PLAINTEXT,
    });

    const conversation = await t.run((ctx) => ctx.db.get(conversationId));
    expect(conversation!.lastMessage!.startsWith("enc:")).toBe(true);
    expect(conversation!.lastMessage).not.toContain("brief");

    const page = await asUser(t, clientId).query(api.chat.getConversations, {
      paginationOpts: { numItems: 20, cursor: null },
    });
    expect(page.page).toHaveLength(1);
    expect(page.page[0].lastMessage).toBe(PLAINTEXT);
  });

  it("writes a format the Node data-export action can decrypt", async () => {
    // dataExport runs under "use node" and uses its own AES-256-GCM helper, so
    // the two implementations must agree on the wire format.
    const ciphertext = await encryptMessage(PLAINTEXT);
    expect(ciphertext.startsWith("enc:")).toBe(true);
    expect(nodeDecrypt(ciphertext)).toBe(PLAINTEXT);
  });

  it("still reads legacy plaintext rows unchanged", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "legacy-client@college.edu");
    const freelancerId = await seedUser(t, "legacy-freelancer@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);

    await t.run((ctx) =>
      ctx.db.insert("messages", {
        conversationId,
        senderId: clientId,
        text: "Message written before encryption existed.",
        createdAt: Date.now(),
        seen: false,
      })
    );

    const messages = await asUser(t, freelancerId).query(api.chat.getMessages, {
      conversationId,
      paginationOpts: { numItems: 50, cursor: null },
    });
    expect(messages.page[0].text).toBe("Message written before encryption existed.");
  });

  it("shows a placeholder rather than ciphertext when a row cannot be decrypted", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "tamper-client@college.edu");
    const freelancerId = await seedUser(t, "tamper-freelancer@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);

    const ciphertext = await encryptMessage("do not modify");
    const parts = ciphertext.split(":");
    // Flip the last byte of the ciphertext body.
    parts[3] = parts[3].slice(0, -2) + (parts[3].endsWith("00") ? "01" : "00");

    await t.run((ctx) =>
      ctx.db.insert("messages", {
        conversationId,
        senderId: clientId,
        text: parts.join(":"),
        createdAt: Date.now(),
        seen: false,
        isEncrypted: true,
      })
    );

    const messages = await asUser(t, clientId).query(api.chat.getMessages, {
      conversationId,
      paginationOpts: { numItems: 50, cursor: null },
    });
    expect(messages.page[0].text).toBe(UNDECRYPTABLE_MESSAGE);
    expect(messages.page[0].text).not.toContain("enc:");
  });

  it("fails the send instead of storing plaintext when the key is missing", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "nokey-client@college.edu");
    const freelancerId = await seedUser(t, "nokey-freelancer@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);

    const key = process.env.MESSAGE_ENCRYPTION_KEY;
    delete process.env.MESSAGE_ENCRYPTION_KEY;
    try {
      await expect(
        asUser(t, clientId).mutation(api.chat.sendMessage, {
          conversationId,
          text: PLAINTEXT,
        })
      ).rejects.toThrow(/MESSAGE_ENCRYPTION_KEY/);
    } finally {
      process.env.MESSAGE_ENCRYPTION_KEY = key;
    }

    expect(await storedMessages(t, conversationId)).toHaveLength(0);
    const conversation = await t.run((ctx) => ctx.db.get(conversationId));
    expect(conversation!.lastMessage).toBeUndefined();
  });
});
