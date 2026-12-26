import { v } from "convex/values";
import { internalMutation } from "./_generated/server";
import { MutationCtx } from "./_generated/server";
import { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";

/**
 * Backfill `uploads` rows from files already referenced by existing records.
 *
 * Run once after deploy:
 *   npx convex run uploads:backfillUploads '{}'
 * (or run uploads:backfillUploads from the Convex dashboard).
 *
 * It processes each table in pages of `batchSize` rows and schedules the next
 * page until every table is done. Verification documents are processed first
 * and win any conflict where two users reference the same file; conflicts are
 * logged with console.warn.
 */

const STAGES = [
  "verificationRequests",
  "profiles",
  "gigs",
  "orders",
  "projectRequests",
  "proposals",
  "messages",
] as const;

type Stage = (typeof STAGES)[number];

const cursorValidator = v.optional(v.union(v.string(), v.null()));

const cursorsValidator = v.optional(
  v.object({
    verificationRequests: cursorValidator,
    profiles: cursorValidator,
    gigs: cursorValidator,
    orders: cursorValidator,
    projectRequests: cursorValidator,
    proposals: cursorValidator,
    messages: cursorValidator,
  })
);

async function recordUpload(
  ctx: MutationCtx,
  storageId: Id<"_storage"> | undefined,
  ownerId: Id<"users">,
  category: string
): Promise<void> {
  if (!storageId) return;

  const existing = await ctx.db
    .query("uploads")
    .withIndex("by_storageId", (q) => q.eq("storageId", storageId))
    .first();

  if (!existing) {
    await ctx.db.insert("uploads", { storageId, ownerId, category });
    return;
  }

  if (existing.ownerId === ownerId) return;

  // The verification document owner always wins.
  if (existing.category !== "verification_doc" && category === "verification_doc") {
    await ctx.db.patch(existing._id, { ownerId, category });
    console.warn(
      `[uploads backfill] ${storageId}: kept verification document owner ` +
        `${ownerId} instead of ${existing.ownerId}`
    );
    return;
  }

  console.warn(
    `[uploads backfill] ${storageId}: conflict between owners ` +
      `${existing.ownerId} (${existing.category}) and ${ownerId} (${category}); ` +
      `kept ${existing.ownerId}`
  );
}

async function backfillDocument(ctx: MutationCtx, stage: Stage, doc: any) {
  switch (stage) {
    case "verificationRequests":
      await recordUpload(ctx, doc.studentId, doc.userId, "verification_doc");
      await recordUpload(ctx, doc.govtId, doc.userId, "verification_doc");
      break;
    case "profiles":
      await recordUpload(ctx, doc.profilePicture, doc.userId, "profile_image");
      for (const item of doc.portfolioItems ?? []) {
        await recordUpload(ctx, item.image, doc.userId, "profile_image");
      }
      break;
    case "gigs":
      for (const image of doc.images ?? []) {
        await recordUpload(ctx, image, doc.freelancerId, "gig_image");
      }
      break;
    case "orders":
      for (const file of doc.deliverables ?? []) {
        await recordUpload(ctx, file, doc.freelancerId, "delivery_attachment");
      }
      break;
    case "projectRequests":
      for (const file of doc.attachments ?? []) {
        await recordUpload(ctx, file, doc.clientId, "project_attachment");
      }
      break;
    case "proposals":
      for (const file of doc.attachments ?? []) {
        await recordUpload(ctx, file, doc.freelancerId, "project_attachment");
      }
      break;
    case "messages":
      await recordUpload(ctx, doc.attachment, doc.senderId, "chat_attachment");
      break;
  }
}

export const backfillUploads = internalMutation({
  args: {
    cursors: cursorsValidator,
    batchSize: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const batchSize = args.batchSize ?? 100;
    const nextCursors: Record<string, string | null> = {};
    let more = false;

    for (const stage of STAGES) {
      const current = args.cursors?.[stage];
      // null means this table was already finished in an earlier run.
      if (current === null) {
        nextCursors[stage] = null;
        continue;
      }
      const page = await (ctx.db.query(stage) as any).paginate({
        numItems: batchSize,
        cursor: current ?? null,
      });
      for (const doc of page.page) {
        await backfillDocument(ctx, stage, doc);
      }
      if (page.isDone) {
        nextCursors[stage] = null;
      } else {
        nextCursors[stage] = page.continueCursor;
        more = true;
      }
    }

    if (more) {
      await ctx.scheduler.runAfter(0, internal.uploads.backfillUploads, {
        cursors: nextCursors as any,
        batchSize,
      });
    }
    return null;
  },
});
