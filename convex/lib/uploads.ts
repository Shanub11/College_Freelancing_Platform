import { MutationCtx, QueryCtx } from "../_generated/server";
import { Id } from "../_generated/dataModel";

export type UploadCategory =
  | "profile_image"
  | "chat_attachment"
  | "verification_doc"
  | "gig_image"
  | "delivery_attachment"
  | "project_attachment";

const MB = 1024 * 1024;

const ALLOWED_IMAGE_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
];

const ALLOWED_DOCUMENT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
];

const ALLOWED_CHAT_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif",
  "application/pdf",
];

export const MAX_UPLOAD_SIZES: Record<UploadCategory, number> = {
  profile_image: 5 * MB,
  chat_attachment: 5 * MB,
  verification_doc: 10 * MB,
  gig_image: 5 * MB,
  delivery_attachment: 10 * MB,
  project_attachment: 10 * MB,
};

export const ALLOWED_UPLOAD_TYPES: Record<UploadCategory, string[]> = {
  profile_image: ALLOWED_IMAGE_TYPES,
  chat_attachment: ALLOWED_CHAT_TYPES,
  verification_doc: ALLOWED_DOCUMENT_TYPES,
  gig_image: ALLOWED_IMAGE_TYPES,
  delivery_attachment: ALLOWED_DOCUMENT_TYPES,
  project_attachment: ALLOWED_DOCUMENT_TYPES,
};

/**
 * Server-side file type and size check for a category. Returns the error
 * message to show, or null when the file is acceptable.
 */
export function uploadValidationError(
  category: UploadCategory,
  contentType: string,
  fileSize: number
): string | null {
  const allowedTypes = ALLOWED_UPLOAD_TYPES[category];
  const maxSize = MAX_UPLOAD_SIZES[category];

  if (!allowedTypes.includes(contentType)) {
    return (
      `Invalid file type "${contentType}". ` +
      `Allowed types for ${category}: ${allowedTypes.join(", ")}`
    );
  }

  if (fileSize > maxSize) {
    return (
      `File size ${(fileSize / 1024 / 1024).toFixed(1)}MB exceeds ` +
      `the ${(maxSize / 1024 / 1024).toFixed(0)}MB limit for ${category}`
    );
  }

  return null;
}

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
 * Throw unless `userId` owns the file recorded by `validateUpload`, and the
 * file metadata still passes the server-side type and size rules for the
 * category it is being saved under. Validation happens in every saving
 * mutation so a browser check alone can never bypass it.
 */
export async function assertOwnsUpload(
  ctx: QueryCtx | MutationCtx,
  userId: Id<"users">,
  storageId: Id<"_storage">,
  category: UploadCategory
): Promise<void> {
  const upload = await getUploadRecord(ctx, storageId);
  if (!upload) {
    throw new Error(
      "This file has not been validated for upload. Please upload it again."
    );
  }
  if (upload.ownerId !== userId) {
    throw new Error("You do not own this file.");
  }

  const metadata = await ctx.db.system.get(storageId);
  if (!metadata) {
    throw new Error("File not found in storage. Upload may have failed.");
  }

  const error = uploadValidationError(
    category,
    metadata.contentType ?? "",
    metadata.size ?? 0
  );
  if (error) {
    throw new Error(error);
  }
}
