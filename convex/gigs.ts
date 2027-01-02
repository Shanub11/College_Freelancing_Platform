import { v } from "convex/values";
import { paginationOptsValidator, paginationResultValidator } from "convex/server";
import { query, mutation } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { enforceRateLimit } from "./rateLimiter";
import { assertNotSuspended } from "./lib/accountStatus";
import { Id } from "./_generated/dataModel";
import { enforceModerationOnFields } from "./moderation";
import { publicProfileValidator, toPublicProfile } from "./lib/publicProfile";
import { assertOwnsUpload } from "./lib/uploads";

const gigShape = {
  _id: v.id("gigs"),
  _creationTime: v.number(),
  freelancerId: v.id("users"),
  title: v.string(),
  description: v.string(),
  category: v.string(),
  subcategory: v.optional(v.string()),
  tags: v.array(v.string()),
  basePrice: v.number(),
  deliveryTime: v.number(),
  images: v.array(v.id("_storage")),
  packages: v.optional(v.array(v.object({
    name: v.string(),
    description: v.string(),
    price: v.number(),
    deliveryTime: v.number(),
    features: v.array(v.string())
  }))),
  isActive: v.boolean(),
  totalOrders: v.number(),
  averageRating: v.optional(v.number()),
};

const gigWithFreelancerValidator = v.object({
  ...gigShape,
  freelancer: v.union(v.null(), publicProfileValidator),
});


export const createGig = mutation({
  args: {
    title: v.string(),
    description: v.string(),
    category: v.string(),
    subcategory: v.optional(v.string()),
    tags: v.array(v.string()),
    basePrice: v.number(),
    deliveryTime: v.number(),
    images: v.array(v.id("_storage")),
    packages: v.optional(v.array(v.object({
      name: v.string(),
      description: v.string(),
      price: v.number(),
      deliveryTime: v.number(),
      features: v.array(v.string())
    }))),
  },
  returns: v.id("gigs"),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    await assertNotSuspended(ctx, userId as Id<"users">);

    await enforceModerationOnFields(ctx, userId as Id<"users">, [
      { fieldName: "gig title", value: args.title },
      { fieldName: "gig description", value: args.description },
    ]);

    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "gig_create",
      5,
      24 * 60 * 60 * 1000,
      "You can only create 5 gigs per day."
    );

    // Verify user is a verified freelancer
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    if (!profile || profile.userType !== "freelancer" || !profile.isVerified) {
      throw new Error("Only verified freelancers can create gigs");
    }

    // Server-side validation
    if (args.title.trim().length < 10) {
      throw new Error("Gig title must be at least 10 characters.");
    }
    if (args.title.length > 200) {
      throw new Error("Gig title is too long. Maximum 200 characters.");
    }
    if (args.description.trim().length < 50) {
      throw new Error(
        "Gig description must be at least 50 characters."
      );
    }
    if (args.basePrice < 50) {
      throw new Error("Minimum gig price is ₹50.");
    }
    if (args.deliveryTime < 1 || args.deliveryTime > 90) {
      throw new Error("Delivery time must be between 1 and 90 days.");
    }
    if (args.tags.length > 10) {
      throw new Error("Maximum 10 tags allowed per gig.");
    }

    for (const image of args.images) {
      await assertOwnsUpload(ctx, userId, image, "gig_image");
    }

    const gigId = await ctx.db.insert("gigs", {
      freelancerId: userId,
      title: args.title,
      description: args.description,
      category: args.category,
      subcategory: args.subcategory,
      tags: args.tags,
      basePrice: args.basePrice,
      deliveryTime: args.deliveryTime,
      images: args.images,
      packages: args.packages,
      isActive: true,
      totalOrders: 0,
    });

    return gigId;
  },
});

export const getGigs = query({
  args: {
    paginationOpts: paginationOptsValidator,
    category: v.optional(v.string()),
    search: v.optional(v.string()),
    minPrice: v.optional(v.number()),
    maxPrice: v.optional(v.number()),
    minRating: v.optional(v.number()),
  },
  returns: paginationResultValidator(gigWithFreelancerValidator),
  handler: async (ctx, args) => {
    const hasPriceFilter =
      args.minPrice !== undefined || args.maxPrice !== undefined;
    const hasRatingFilter = args.minRating !== undefined;
    const searchTerm = args.search?.trim();

    let result;

    if (searchTerm) {
      let gigQuery = ctx.db
        .query("gigs")
        .withSearchIndex("search_gigs", (q) => {
          const baseSearch = q.search("title", searchTerm).eq("isActive", true);
          if (args.category) {
            return baseSearch.eq("category", args.category);
          }
          return baseSearch;
        });

      if (args.minPrice !== undefined) {
        gigQuery = gigQuery.filter((q) =>
          q.gte(q.field("basePrice"), args.minPrice!)
        );
      }
      if (args.maxPrice !== undefined) {
        gigQuery = gigQuery.filter((q) =>
          q.lte(q.field("basePrice"), args.maxPrice!)
        );
      }
      if (hasRatingFilter) {
        gigQuery = gigQuery.filter((q) =>
          q.and(
            q.neq(q.field("averageRating"), undefined),
            q.gte(q.field("averageRating"), args.minRating!)
          )
        );
      }

      result = await gigQuery.paginate(args.paginationOpts);
    } else if (hasPriceFilter) {
      // Price ranges are an index range, so the scan only visits gigs in the
      // requested range. Lowest price first.
      let gigQuery;
      if (args.category) {
        gigQuery = ctx.db
          .query("gigs")
          .withIndex("by_category_and_active_and_price", (q) => {
            const base = q
              .eq("category", args.category!)
              .eq("isActive", true);
            if (args.minPrice !== undefined && args.maxPrice !== undefined) {
              return base
                .gte("basePrice", args.minPrice)
                .lte("basePrice", args.maxPrice);
            }
            if (args.minPrice !== undefined) {
              return base.gte("basePrice", args.minPrice);
            }
            return base.lte("basePrice", args.maxPrice!);
          })
          .order("asc");
      } else {
        gigQuery = ctx.db
          .query("gigs")
          .withIndex("by_active_and_price", (q) => {
            const base = q.eq("isActive", true);
            if (args.minPrice !== undefined && args.maxPrice !== undefined) {
              return base
                .gte("basePrice", args.minPrice)
                .lte("basePrice", args.maxPrice);
            }
            if (args.minPrice !== undefined) {
              return base.gte("basePrice", args.minPrice);
            }
            return base.lte("basePrice", args.maxPrice!);
          })
          .order("asc");
      }

      if (hasRatingFilter) {
        gigQuery = gigQuery.filter((q) =>
          q.and(
            q.neq(q.field("averageRating"), undefined),
            q.gte(q.field("averageRating"), args.minRating!)
          )
        );
      }
      result = await gigQuery.paginate(args.paginationOpts);
    } else {
      // No price filter: newest first.
      let gigQuery;
      if (args.category) {
        gigQuery = ctx.db
          .query("gigs")
          .withIndex("by_category_and_active", (q) =>
            q.eq("category", args.category!).eq("isActive", true)
          );
      } else {
        gigQuery = ctx.db
          .query("gigs")
          .withIndex("by_active", (q) => q.eq("isActive", true));
      }
      if (hasRatingFilter) {
        gigQuery = gigQuery.filter((q) =>
          q.and(
            q.neq(q.field("averageRating"), undefined),
            q.gte(q.field("averageRating"), args.minRating!)
          )
        );
      }
      result = await gigQuery.order("desc").paginate(args.paginationOpts);
    }

    // Get freelancer profiles for each gig on this page
    const page = await Promise.all(
      result.page.map(async (gig) => {
        const freelancer = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", gig.freelancerId))
          .unique();
        return { ...gig, freelancer: freelancer ? toPublicProfile(freelancer) : null };
      })
    );

    return { ...result, page };
  },
});

export const getGig = query({
  args: { gigId: v.id("gigs") },
  returns: v.union(v.null(), v.object({ ...gigShape, freelancer: v.union(v.null(), publicProfileValidator) })),
  handler: async (ctx, args) => {
    const gig = await ctx.db.get(args.gigId);
    if (!gig) return null;

    const freelancer = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", gig.freelancerId))
      .unique();

    return { ...gig, freelancer: freelancer ? toPublicProfile(freelancer) : null };
  },
});

export const getMyGigs = query({
  args: {},
  returns: v.array(v.object(gigShape)),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return [];

    // Cap at 100 — no freelancer legitimately needs more than this
    // on a single dashboard load. Use pagination if ever needed beyond 100.
    const gigs = await ctx.db
      .query("gigs")
      .withIndex("by_freelancer", (q) => q.eq("freelancerId", userId))
      .take(100);

    return gigs;
  },
});

// searchGigs was removed — it was a duplicate of getGigs({ search: term }).
// Use api.gigs.getGigs({ search: ..., category: ... }) with usePaginatedQuery
// from the frontend.


export const updateGig = mutation({
  args: {
    gigId: v.id("gigs"),
    title: v.optional(v.string()),
    description: v.optional(v.string()),
    basePrice: v.optional(v.number()),
    deliveryTime: v.optional(v.number()),
    isActive: v.optional(v.boolean()),
  },
  returns: v.id("gigs"),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const gig = await ctx.db.get(args.gigId);
    if (!gig || gig.freelancerId !== userId) {
      throw new Error("Gig not found or unauthorized");
    }

    await assertNotSuspended(ctx, userId as Id<"users">);

    // Apply the same server-side validation as createGig so a
    // freelancer cannot use the update path to bypass the creation rules.
    if (args.title !== undefined) {
      if (args.title.trim().length < 10) {
        throw new Error("Gig title must be at least 10 characters.");
      }
      if (args.title.length > 200) {
        throw new Error("Gig title is too long. Maximum 200 characters.");
      }
    }
    if (args.description !== undefined && args.description.trim().length < 50) {
      throw new Error("Gig description must be at least 50 characters.");
    }
    if (args.basePrice !== undefined && args.basePrice < 50) {
      throw new Error("Minimum gig price is ₹50.");
    }
    if (args.deliveryTime !== undefined && (args.deliveryTime < 1 || args.deliveryTime > 90)) {
      throw new Error("Delivery time must be between 1 and 90 days.");
    }

    const updates: any = {};
    if (args.title !== undefined) updates.title = args.title;
    if (args.description !== undefined) updates.description = args.description;
    if (args.basePrice !== undefined) updates.basePrice = args.basePrice;
    if (args.deliveryTime !== undefined) updates.deliveryTime = args.deliveryTime;
    if (args.isActive !== undefined) updates.isActive = args.isActive;

    await ctx.db.patch(args.gigId, updates);
    return args.gigId;
  },
});

// Mutation to toggle a gig between active and paused states.
export const toggleGigStatus = mutation({
  args: {
    gigId: v.id("gigs"),
  },
  returns: v.boolean(), // returns the new isActive state
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const gig = await ctx.db.get(args.gigId);
    if (!gig || gig.freelancerId !== userId) {
      throw new Error("Gig not found or unauthorized");
    }

    await assertNotSuspended(ctx, userId as Id<"users">);

    const newIsActive = !gig.isActive;
    await ctx.db.patch(args.gigId, { isActive: newIsActive });
    return newIsActive;
  },
});
