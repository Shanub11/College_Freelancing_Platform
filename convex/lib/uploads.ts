import { MutationCtx, QueryCtx } from "../_generated/server";
import { Id } from "../_generated/dataModel";

export type UploadCategory =
  | "profile_image"
  | "chat_attachment"
  | "verification_doc"
  | "gig_image"
  | "delivery_attachment"
  | "project_attachment";

/**
 * Return the uploads row for a storage file, if any.
 */
export async function getUploadRecord(
  ctx: QueryCtx | MutationCtx,
  storageId: Id<"_storage">
) {
  return await ctx.db
    .query("uploads")
    .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
    .first();
}

/**
 * Throw unless `userId` owns the file recorded by `validateUpload`.
 *
 * `category` states the intended use. Ownership is checked independently of
 * the category, so a file validated for one purpose can never be taken from
 * another user for a different purpose.
 */
export async function assertOwnsUpload(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  storageId: Id<"_storage">,
  category: UploadCategory
): Promise<void> {
  void category;
  const upload = await getUploadRecord(ctx, storageId);
  if (!upload) {
    throw new Error(
      "This file has not been validated for upload. Please upload it again."
    );
  }
  if (upload.ownerId !== userId) {
    throw new Error("You do not own this file.");
  }
}
