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
      for (const message of entry.messages ?? []) {
        if (message.isEncrypted && typeof message.text === "string") {
          const plaintext = decrypt(message.text);
          // decrypt() fails safe by returning the ciphertext unchanged.
          message.text = isEncrypted(plaintext)
            ? "[unable to decrypt this message]"
            : plaintext;
        }
      }
    }

    return data;
  },
});
