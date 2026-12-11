"use node";

import { v } from "convex/values";
import { action } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import { decrypt, isEncrypted } from "./lib/encryption";
import { Id } from "./_generated/dataModel";

/**
 * Self-service data export (DPDP / GDPR right of access).
 *
 * `accounts.collectExportData` gathers every row belonging to the signed-in
 * user. Decryption happens here, in a Node action, because message text is
 * AES-256-GCM encrypted at rest and the key is only available to Node actions.
 */
export const exportMyData = action({
  args: {},
  returns: v.any(),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) {
      throw new Error("You must be signed in to export your data.");
    }

    const data: any = await ctx.runQuery(
      internal.accounts.collectExportData,
      { userId: userId as Id<"users"> }
    );

    // Messages are stored encrypted; hand the user their plaintext.
    for (const entry of data.conversations ?? []) {
      // The conversation-list preview is message text as well.
      if (typeof entry.conversation?.lastMessage === "string") {
        const preview = decrypt(entry.conversation.lastMessage);
        entry.conversation.lastMessage = isEncrypted(preview)
          ? "[unable to decrypt this message]"
          : preview;
      }

      for (const message of entry.messages ?? []) {
        if (typeof message.text !== "string") continue;
        // Decrypt by value, not by the stored flag: a legacy row or a row whose
        // flag drifted must never hand the user ciphertext, and `decrypt`
        // returns plaintext unchanged.
        const plaintext = decrypt(message.text);
        // decrypt() fails safe by returning the ciphertext unchanged.
        message.text = isEncrypted(plaintext)
          ? "[unable to decrypt this message]"
          : plaintext;
      }
    }

    return data;
  },
});
