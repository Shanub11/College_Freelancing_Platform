import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { encryptMessage } from "./lib/messageCipher";
import { parseCiphertext } from "./lib/messageFormat";

/**
 * Operator-run backfill for chat history written before the send path
 * encrypted messages.
 *
 * `chat.sendMessage` now stores AES-256-GCM ciphertext, but rows created before
 * that change are still plaintext. These internal mutations convert them in
 * place. They are `internalMutation`s, so nothing in the app can call them: an
 * operator runs them with the Convex CLI (see README → "Encrypting existing
 * chat history").
 *
 * Guarantees:
 *  - Idempotent. A row is skipped only when its text parses as ciphertext
 *    (`parseCiphertext`, the whole wire format); it then has a stale
 *    `isEncrypted` flag corrected. Legacy plaintext that happens to start with
 *    "enc:" does not parse, so it is encrypted like any other legacy row.
 *    Repeated runs and mixed plaintext/ciphertext tables are safe.
 *  - Atomic per row. Each row is encrypted first, then text and flag are written
 *    in one `patch`; a mutation that throws (for example because
 *    MESSAGE_ENCRYPTION_KEY is missing) rolls the whole batch back, so no row is
 *    ever left flagged encrypted while still plaintext.
 *  - Bounded. Each call handles at most `limit` documents and returns a cursor;
 *    run it again with that cursor until `isDone` is true.
 */

const DEFAULT_BATCH = 100;
const MAX_BATCH = 500;

function batchSize(limit: number | undefined): number {
  if (limit === undefined || !Number.isFinite(limit)) return DEFAULT_BATCH;
  return Math.min(Math.max(Math.floor(limit), 1), MAX_BATCH);
}

const cursorValidator = v.optional(v.union(v.string(), v.null()));

/** Encrypts legacy plaintext `messages.text` rows, one bounded batch per call. */
export const encryptExistingMessages = internalMutation({
  args: {
    cursor: cursorValidator,
    limit: v.optional(v.number()),
  },
  returns: v.object({
    scanned: v.number(),
    encrypted: v.number(),
    alreadyEncrypted: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("messages")
      .order("asc")
      .paginate({ numItems: batchSize(args.limit), cursor: args.cursor ?? null });

    let encrypted = 0;
    let alreadyEncrypted = 0;

    for (const message of page.page) {
      if (parseCiphertext(message.text)) {
        // Ciphertext from the current send path. Never re-encrypt it — that
        // would change the stored value on every run.
        alreadyEncrypted++;
        if (message.isEncrypted !== true) {
          await ctx.db.patch(message._id, { isEncrypted: true });
        }
        continue;
      }

      const ciphertext = await encryptMessage(message.text);
      await ctx.db.patch(message._id, { text: ciphertext, isEncrypted: true });
      encrypted++;
    }

    return {
      scanned: page.page.length,
      encrypted,
      alreadyEncrypted,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});

/**
 * Encrypts legacy plaintext `conversations.lastMessage` previews. The preview is
 * message text (it is rendered in the conversation list), so it is encrypted by
 * the send path too; this covers threads whose last message predates that.
 */
export const encryptConversationPreviews = internalMutation({
  args: {
    cursor: cursorValidator,
    limit: v.optional(v.number()),
  },
  returns: v.object({
    scanned: v.number(),
    encrypted: v.number(),
    alreadyEncrypted: v.number(),
    isEmpty: v.number(),
    isDone: v.boolean(),
    continueCursor: v.string(),
  }),
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("conversations")
      .order("asc")
      .paginate({ numItems: batchSize(args.limit), cursor: args.cursor ?? null });

    let encrypted = 0;
    let alreadyEncrypted = 0;
    let isEmpty = 0;

    for (const conversation of page.page) {
      const preview = conversation.lastMessage;
      if (preview === undefined) {
        isEmpty++;
        continue;
      }
      if (parseCiphertext(preview)) {
        alreadyEncrypted++;
        continue;
      }

      await ctx.db.patch(conversation._id, {
        lastMessage: await encryptMessage(preview),
      });
      encrypted++;
    }

    return {
      scanned: page.page.length,
      encrypted,
      alreadyEncrypted,
      isEmpty,
      isDone: page.isDone,
      continueCursor: page.continueCursor,
    };
  },
});
