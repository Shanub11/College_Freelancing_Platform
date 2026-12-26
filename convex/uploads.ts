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
 * Each run processes one page of one table (the stage), then schedules the
 * next page of the same table, or the first page of the next table when the
 * current one is done. Real Convex allows only one paginated query per
 * function, so the work is split across scheduled runs. Verification documents
 * are processed first and win any conflict where two users reference the same
 * file; conflicts are logged with console.warn.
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
    stage: v.optional(v.string()),
    cursor: cursorValidator,
    batchSize: v.optional(v.number()),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const batchSize = args.batchSize ?? 100;
    const stageName = args.stage ?? STAGES[0];
    const stageIndex = STAGES.indexOf(stageName as Stage);
    if (stageIndex === -1) {
      throw new Error(`Unknown backfill stage: ${stageName}`);
    }
    const stage = STAGES[stageIndex];

    const page = await (ctx.db.query(stage) as any).paginate({
      numItems: batchSize,
      cursor: args.cursor ?? null,
    });
    for (const doc of page.page) {
      await backfillDocument(ctx, stage, doc);
    }

    if (!page.isDone) {
      await ctx.scheduler.runAfter(0, internal.uploads.backfillUploads, {
        stage,
        cursor: page.continueCursor,
        batchSize,
      });
      return null;
    }

    const nextStage = STAGES[stageIndex + 1];
    if (nextStage) {
      await ctx.scheduler.runAfter(0, internal.uploads.backfillUploads, {
        stage: nextStage,
        cursor: null,
        batchSize,
      });
    }
    return null;
  },
});
