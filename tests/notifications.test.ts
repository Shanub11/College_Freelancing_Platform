import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";
import schema from "../convex/schema";
import { api } from "../convex/_generated/api";

/**
 * P1 #8: message notifications. The recipient must get exactly one routable
 * row per 15-minute window, the sender must never be notified of their own
 * message, and a non-participant must be rejected without side effects.
 */

const modules = import.meta.glob("../convex/**/*.ts");

type Harness = ReturnType<typeof convexTest>;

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

async function notificationsFor(t: Harness, userId: any) {
  return await t.run((ctx) =>
    ctx.db
      .query("notifications")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect()
  );
}

describe("chat message notifications", () => {
  it("notifies only the recipient with a routable link and updates unread state", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "msg-client@college.edu");
    const freelancerId = await seedUser(t, "msg-freelancer@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);

    await asUser(t, clientId).mutation(api.chat.sendMessage, {
      conversationId,
      text: "Here is the brief for the landing page.",
    });

    const recipientRows = await notificationsFor(t, freelancerId);
    expect(recipientRows).toHaveLength(1);
    expect(recipientRows[0].type).toBe("new_message");
    expect(recipientRows[0].link).toBe("/dashboard?chat=1");
    // The notification must not leak the encrypted transcript.
    expect(recipientRows[0].message).not.toMatch(/brief for the landing page/);

    // The sender is not notified about their own message.
    expect(await notificationsFor(t, clientId)).toHaveLength(0);

    const conversation = await t.run((ctx) => ctx.db.get(conversationId));
    expect(conversation!.freelancerUnreadCount).toBe(1);
    expect(conversation!.clientUnreadCount).toBe(0);
  });

  it("throttles repeat message rows even when another notification type lands in between", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "throttle-client@college.edu");
    const freelancerId = await seedUser(t, "throttle-freelancer@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);

    await asUser(t, clientId).mutation(api.chat.sendMessage, {
      conversationId,
      text: "First message.",
    });

    // A payment notice arrives after the message notice but inside the window.
    await t.run((ctx) =>
      ctx.db.insert("notifications", {
        userId: freelancerId,
        type: "payment_received",
        message: "Payment confirmed.",
        isRead: false,
        link: "/dashboard?tab=orders",
      })
    );

    await asUser(t, clientId).mutation(api.chat.sendMessage, {
      conversationId,
      text: "Second message inside the throttle window.",
    });

    const rows = await notificationsFor(t, freelancerId);
    expect(rows.filter((row) => row.type === "new_message")).toHaveLength(1);
    expect(await notificationsFor(t, clientId)).toHaveLength(0);

    const conversation = await t.run((ctx) => ctx.db.get(conversationId));
    expect(conversation!.freelancerUnreadCount).toBe(2);
  });

  it("rejects a non-participant without sending a message or a notification", async () => {
    const t = convexTest(schema, modules);
    const clientId = await seedUser(t, "authz-client@college.edu");
    const freelancerId = await seedUser(t, "authz-freelancer@college.edu");
    const strangerId = await seedUser(t, "authz-stranger@college.edu");
    const conversationId = await seedConversation(t, clientId, freelancerId);

    await expect(
      asUser(t, strangerId).mutation(api.chat.sendMessage, {
        conversationId,
        text: "I should not be able to post here.",
      })
    ).rejects.toThrow(/unauthorized|not part of this conversation/i);

    expect(await notificationsFor(t, freelancerId)).toHaveLength(0);
    expect(await notificationsFor(t, clientId)).toHaveLength(0);

    const messages = await t.run((ctx) =>
      ctx.db
        .query("messages")
        .withIndex("by_conversation", (q) => q.eq("conversationId", conversationId))
        .collect()
    );
    expect(messages).toHaveLength(0);
  });
});
