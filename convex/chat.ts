import { v } from "convex/values";
import { mutation, query, internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { paginationOptsValidator } from "convex/server";
import { internal } from "./_generated/api";
import { enforceModeration } from "./moderation";
import { enforceRateLimit } from "./rateLimiter";
import { assertNotSuspended } from "./lib/accountStatus";
import { decryptMessage, encryptMessage } from "./lib/messageCipher";
import { signedFileUrl } from "./lib/fileAccess";
import { Id } from "./_generated/dataModel";
import { assertOwnsUpload } from "./lib/uploads";

export const getOrCreateConversation = mutation({
  args: {
    projectId: v.optional(v.id("projectRequests")),
    clientId: v.id("users"),
    freelancerId: v.id("users"),
  },
  returns: v.id("conversations"),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Unauthorized");

    // SECURITY: The caller must be one of the two declared participants.
    // Without this check, any logged-in user could create a conversation
    // between two arbitrary third parties who never consented to talk.
    if (userId !== args.clientId && userId !== args.freelancerId) {
      throw new Error("Unauthorized: you can only start conversations you are part of.");
    }

    await assertNotSuspended(ctx, userId as Id<"users">);

    // RACE CONDITION FIX: Use deterministic participant IDs.
    // Sort both user IDs so the pair is always stored in the same order
    // regardless of who initiates — this prevents duplicate conversations.
    const ids = [args.clientId as string, args.freelancerId as string].sort();
    const participant1Id = ids[0] as Id<"users">;
    const participant2Id = ids[1] as Id<"users">;


    // Primary lookup: use the deterministic index (fast, no duplicates).
    const existingByParticipants = await ctx.db
      .query("conversations")
      .withIndex("by_participants", (q) =>
        q.eq("participant1Id", participant1Id).eq("participant2Id", participant2Id)
      )
      .first();

    if (existingByParticipants) {
      return existingByParticipants._id;
    }

    // Fallback: check legacy conversations that predate the participant fields.
    // These were created before the by_participants index was added.
    const legacyAsClient = await ctx.db
      .query("conversations")
      .withIndex("by_client", (q) => q.eq("clientId", args.clientId))
      .filter((q) => q.eq(q.field("freelancerId"), args.freelancerId))
      .first();

    if (legacyAsClient) {
      // Backfill participant fields so future lookups use the fast index.
      await ctx.db.patch(legacyAsClient._id, { participant1Id, participant2Id });
      return legacyAsClient._id;
    }

    const legacyAsFreelancer = await ctx.db
      .query("conversations")
      .withIndex("by_freelancer", (q) => q.eq("freelancerId", args.clientId))
      .filter((q) => q.eq(q.field("clientId"), args.freelancerId))
      .first();

    if (legacyAsFreelancer) {
      // Backfill participant fields so future lookups use the fast index.
      await ctx.db.patch(legacyAsFreelancer._id, { participant1Id, participant2Id });
      return legacyAsFreelancer._id;
    }

    // No existing conversation found — create a new one with participant fields.
    const conversationId = await ctx.db.insert("conversations", {
      projectId: args.projectId,
      clientId: args.clientId,
      freelancerId: args.freelancerId,
      updatedAt: Date.now(),
      clientUnreadCount: 0,
      freelancerUnreadCount: 0,
      participant1Id,
      participant2Id,
    });

    return conversationId;
  },
});

export const sendMessage = mutation({
  args: {
    conversationId: v.id("conversations"),
    text: v.string(),
    attachment: v.optional(v.id("_storage")),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Unauthorized");

    // SECURITY FIX: Verify sender is a participant before sending.
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) throw new Error("Conversation not found");

    const isParticipant =
      conversation.clientId === userId ||
      conversation.freelancerId === userId;

    if (!isParticipant) {
      throw new Error("Unauthorized: You are not part of this conversation");
    }

    await assertNotSuspended(ctx, userId as Id<"users">);

    if (args.attachment) {
      await assertOwnsUpload(ctx, userId, args.attachment, "chat_attachment");
    }

    // Server-side message length validation
    if (args.text.trim().length === 0) {
      throw new Error("Message cannot be empty.");
    }
    if (args.text.length > 5000) {
      throw new Error("Message is too long. Maximum 5000 characters allowed.");
    }
    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "message_send",
      20,
      60 * 1000,
      "You are sending messages too quickly. Please slow down."
    );

    await enforceModeration(ctx, userId, args.text, "chat");

    // Encrypt before the row exists: a send can never persist plaintext. This
    // throws if MESSAGE_ENCRYPTION_KEY is missing, which fails the mutation
    // instead of quietly writing an unencrypted message.
    const encryptedText = await encryptMessage(args.text);

    await ctx.db.insert("messages", {
      conversationId: args.conversationId,
      senderId: userId,
      text: encryptedText,
      createdAt: Date.now(),
      seen: false,
      attachment: args.attachment,
      isEncrypted: true,
    });

    let clientUnreadCount = conversation.clientUnreadCount || 0;
    let freelancerUnreadCount = conversation.freelancerUnreadCount || 0;

    if (userId === conversation.clientId) {
      freelancerUnreadCount += 1;
    } else if (userId === conversation.freelancerId) {
      clientUnreadCount += 1;
    }

    await ctx.db.patch(args.conversationId, {
      // The preview shown in the conversation list is message text, so it is
      // stored encrypted too and rendered by `getConversations`.
      lastMessage: encryptedText,
      updatedAt: Date.now(),
      clientUnreadCount,
      freelancerUnreadCount,
    });

    // In-app notification so the recipient sees new messages outside the chat.
    // Deliberately no message preview: the transcript is stored encrypted, and
    // notifications are plain table rows. One notice per 15 minutes per thread
    // keeps rapid back-and-forth from flooding the list.
    const recipientId =
      userId === conversation.clientId
        ? conversation.freelancerId
        : conversation.clientId;
    // Check recent rows rather than only the newest one: another notification
    // type arriving between two messages must not defeat the throttle.
    const recentNotices = await ctx.db
      .query("notifications")
      .withIndex("by_user", (q) => q.eq("userId", recipientId))
      .order("desc")
      .take(10);
    const alreadyNotifiedRecently = recentNotices.some(
      (notice) =>
        notice.type === "new_message" &&
        Date.now() - notice._creationTime < 15 * 60 * 1000
    );

    if (!alreadyNotifiedRecently) {
      await ctx.db.insert("notifications", {
        userId: recipientId,
        type: "new_message",
        message: "You have a new message in your workspace.",
        isRead: false,
        // Chat is a modal; this opens it from the notification bell.
        link: "/dashboard?chat=1",
      });
    }

    return null;
  },
});

export const getMessages = query({
  args: {
    conversationId: v.id("conversations"),
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const empty = { page: [], isDone: true, continueCursor: "" };
    const userId = await getAuthUserId(ctx);
    if (!userId) return empty;

    // SECURITY FIX: Verify the requesting user is actually a participant
    // in this conversation before returning any messages.
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) return empty;

    const isParticipant =
      conversation.clientId === userId ||
      conversation.freelancerId === userId;

    if (!isParticipant) {
      // Do not throw — returning an empty page avoids leaking
      // whether the conversation exists at all.
      return empty;
    }

    // Newest first for pagination; the UI reverses the loaded pages so the
    // transcript still reads oldest to newest.
    const result = await ctx.db
      .query("messages")
      .withIndex("by_conversation", (q) =>
        q.eq("conversationId", args.conversationId)
      )
      .order("desc")
      .paginate(args.paginationOpts);

    const page = await Promise.all(result.page.map(async (msg) => {
      return {
        ...msg,
        // Plaintext for the participants; legacy plaintext rows pass through.
        text: await decryptMessage(msg.text),
        // The attachment is private: only a signed, short-lived link for a
        // conversation participant is returned, never the permanent storage
        // URL. The caller was checked above.
        attachmentUrl: msg.attachment
          ? await signedFileUrl(msg.attachment)
          : null,
      };
    }));

    return { ...result, page };
  },
});

export const getConversations = query({
  args: {
    paginationOpts: paginationOptsValidator,
  },
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return { page: [], isDone: true, continueCursor: "" };

    // Use indexed queries instead of full table scan filter.
    // Fetch conversations where user is either the client or the freelancer.
    // We take up to 50 from each side then merge and sort.
    const asClient = await ctx.db
      .query("conversations")
      .withIndex("by_client", (q) => q.eq("clientId", userId))
      .order("desc")
      .take(50);

    const asFreelancer = await ctx.db
      .query("conversations")
      .withIndex("by_freelancer", (q) => q.eq("freelancerId", userId))
      .order("desc")
      .take(50);

    // Merge both lists, remove duplicates by _id
    const seen = new Set<string>();
    const allConversations: typeof asClient = [];
    
    for (const conv of [...asClient, ...asFreelancer]) {
      if (!seen.has(conv._id)) {
        seen.add(conv._id);
        allConversations.push(conv);
      }
    }

    // Sort merged list by updatedAt descending
    allConversations.sort((a, b) => b.updatedAt - a.updatedAt);

    // Apply manual pagination using paginationOpts
    // paginationOptsValidator gives us numItems and cursor
    const numItems = args.paginationOpts.numItems ?? 20;
    const cursor = args.paginationOpts.cursor;
    
    // Find the start index based on cursor
    let startIndex = 0;
    if (cursor) {
      const cursorIndex = allConversations.findIndex(
        (c) => c._id === cursor
      );
      startIndex = cursorIndex !== -1 ? cursorIndex + 1 : 0;
    }

    const pageConversations = allConversations.slice(
      startIndex, 
      startIndex + numItems
    );
    
    const isDone = startIndex + numItems >= allConversations.length;
    const lastItem = pageConversations[pageConversations.length - 1];
    const continueCursor = isDone ? "" : (lastItem?._id ?? "");

    // Deduplicate by other participant (keep most recent conv per person)
    const uniqueConversations: typeof pageConversations = [];
    const seenUsers = new Set<string>();
    
    for (const c of pageConversations) {
      const otherUserId = c.clientId === userId 
        ? c.freelancerId 
        : c.clientId;
      if (!seenUsers.has(otherUserId)) {
        seenUsers.add(otherUserId);
        uniqueConversations.push(c);
      }
    }

    // Enrich with other participant's details and unread count
    const page = await Promise.all(
      uniqueConversations.map(async (c) => {
        const otherUserId = c.clientId === userId 
          ? c.freelancerId 
          : c.clientId;
        
        const profile = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", otherUserId))
          .unique();

        const unreadCount =
          userId === c.clientId
            ? (c.clientUnreadCount || 0)
            : (c.freelancerUnreadCount || 0);

        return {
          _id: c._id,
          otherUserId,
          otherUserName: profile
            ? `${profile.firstName} ${profile.lastName}`
            : "Unknown User",
          otherUserPicture: profile?.profilePicture,
          lastMessage:
            c.lastMessage === undefined
              ? undefined
              : await decryptMessage(c.lastMessage),
          updatedAt: c.updatedAt,
          unreadCount,
        };
      })
    );

    return {
      page,
      isDone,
      continueCursor,
    };
  }
});

// Number of messages marked seen per transaction. Keeps every mutation well
// below Convex's per-transaction write limits while still clearing a typical
// conversation in one call.
const SEEN_BATCH_SIZE = 200;

export const markAsRead = mutation({
  args: { conversationId: v.id("conversations") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    // SECURITY: Verify the caller is a participant in this conversation.
    // Without this check any authenticated user could clear another user's
    // unread count and mark their messages as seen.
    const conversation = await ctx.db.get(args.conversationId);
    if (!conversation) return null;

    const isParticipant =
      conversation.clientId === userId ||
      conversation.freelancerId === userId;

    if (!isParticipant) {
      throw new Error("Unauthorized: you are not part of this conversation.");
    }

    // Clear the unread counter straight away; the seen flags are written in
    // bounded batches so a long thread never needs an unbounded collect.
    if (userId === conversation.clientId) {
      await ctx.db.patch(args.conversationId, { clientUnreadCount: 0 });
    } else {
      await ctx.db.patch(args.conversationId, { freelancerUnreadCount: 0 });
    }

    const clearedAll = await markSeenBatch(ctx, args.conversationId, userId);
    if (!clearedAll) {
      await ctx.scheduler.runAfter(0, internal.chat.markAsReadBatch, {
        conversationId: args.conversationId,
        readerId: userId,
      });
    }

    return null;
  },
});

export const markAsReadBatch = internalMutation({
  args: {
    conversationId: v.id("conversations"),
    readerId: v.id("users"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const clearedAll = await markSeenBatch(
      ctx,
      args.conversationId,
      args.readerId
    );
    if (!clearedAll) {
      await ctx.scheduler.runAfter(0, internal.chat.markAsReadBatch, {
        conversationId: args.conversationId,
        readerId: args.readerId,
      });
    }

    return null;
  },
});

// Marks up to SEEN_BATCH_SIZE messages from other senders in the conversation
// as seen. Returns true when no more unseen messages from the other side
// remain.
async function markSeenBatch(
  ctx: MutationCtx,
  conversationId: Id<"conversations">,
  readerId: Id<"users">
): Promise<boolean> {
  const messages = await ctx.db
    .query("messages")
    .withIndex("by_conversation_and_seen", (q) =>
      q.eq("conversationId", conversationId).eq("seen", false)
    )
    .filter((q) => q.neq(q.field("senderId"), readerId))
    .take(SEEN_BATCH_SIZE);

  for (const msg of messages) {
    await ctx.db.patch(msg._id, { seen: true });
  }

  return messages.length < SEEN_BATCH_SIZE;
}

export const generateUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    // SECURITY: Only authenticated users may generate upload URLs.
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Unauthorized");
    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "storage_upload_url",
      20,
      60 * 60 * 1000,
      "Too many uploads started in the last hour. Please try again later."
    );
    return await ctx.storage.generateUploadUrl();
  }
});