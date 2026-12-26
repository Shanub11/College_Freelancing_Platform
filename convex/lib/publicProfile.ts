import { v } from "convex/values";
import { Doc } from "../_generated/dataModel";

/**
 * Public view of a profile, for any viewer who is not the owner or an admin.
 *
 * Every field is copied explicitly from an allow-list; never spread the whole
 * profile document. Bank details, Razorpay ids, college email, the student ID
 * file, admin/moderation flags and email-verification state stay private.
 *
 * Derived fields such as `profilePictureUrl` are added by each query after
 * calling this helper.
 */
export const publicProfileShape = {
  _id: v.id("profiles"),
  userId: v.id("users"),
  userType: v.union(v.literal("freelancer"), v.literal("client"), v.literal("admin")),
  firstName: v.string(),
  lastName: v.string(),
  profilePicture: v.optional(v.id("_storage")),
  bio: v.optional(v.string()),
  tagline: v.optional(v.string()),
  collegeName: v.optional(v.string()),
  graduationYear: v.optional(v.number()),
  isVerified: v.boolean(),
  skills: v.optional(v.array(v.string())),
  portfolioItems: v.optional(
    v.array(
      v.object({
        id: v.string(),
        title: v.string(),
        description: v.string(),
        image: v.optional(v.id("_storage")),
        link: v.optional(v.string()),
      })
    )
  ),
  company: v.optional(v.string()),
  identity: v.optional(v.string()),
  hiringPreferences: v.optional(v.array(v.string())),
  preferredCommunication: v.optional(v.string()),
  website: v.optional(v.string()),
  linkedin: v.optional(v.string()),
  industry: v.optional(v.string()),
  teamSize: v.optional(v.string()),
  paymentVerified: v.optional(v.boolean()),
  averageRating: v.optional(v.number()),
  totalReviews: v.number(),
  tier: v.optional(
    v.union(
      v.literal("Newcomer"),
      v.literal("Rising Talent"),
      v.literal("Pro"),
      v.literal("Expert"),
      v.literal("Elite")
    )
  ),
  isPayoutReady: v.optional(v.boolean()),
  publicSlug: v.optional(v.string()),
  isPublicProfile: v.optional(v.boolean()),
  privacySettings: v.optional(
    v.object({
      showEarnings: v.boolean(),
      anonymizeClients: v.boolean(),
    })
  ),
};

export const publicProfileValidator = v.object(publicProfileShape);

export type PublicProfile = {
  _id: Doc<"profiles">["_id"];
  userId: Doc<"profiles">["userId"];
  userType: Doc<"profiles">["userType"];
  firstName: string;
  lastName: string;
  profilePicture?: Doc<"profiles">["profilePicture"];
  bio?: string;
  tagline?: string;
  collegeName?: string;
  graduationYear?: number;
  isVerified: boolean;
  skills?: string[];
  portfolioItems?: Doc<"profiles">["portfolioItems"];
  company?: string;
  identity?: string;
  hiringPreferences?: string[];
  preferredCommunication?: string;
  website?: string;
  linkedin?: string;
  industry?: string;
  teamSize?: string;
  paymentVerified?: boolean;
  averageRating?: number;
  totalReviews: number;
  tier?: Doc<"profiles">["tier"];
  isPayoutReady?: boolean;
  publicSlug?: string;
  isPublicProfile?: boolean;
  privacySettings?: Doc<"profiles">["privacySettings"];
};

export function toPublicProfile(profile: Doc<"profiles">): PublicProfile {
  return {
    _id: profile._id,
    userId: profile.userId,
    userType: profile.userType,
    firstName: profile.firstName,
    lastName: profile.lastName,
    profilePicture: profile.profilePicture,
    bio: profile.bio,
    tagline: profile.tagline,
    collegeName: profile.collegeName,
    graduationYear: profile.graduationYear,
    isVerified: profile.isVerified,
    skills: profile.skills,
    portfolioItems: profile.portfolioItems?.map((item) => ({
      id: item.id,
      title: item.title,
      description: item.description,
      image: item.image,
      link: item.link,
    })),
    company: profile.company,
    identity: profile.identity,
    hiringPreferences: profile.hiringPreferences,
    preferredCommunication: profile.preferredCommunication,
    website: profile.website,
    linkedin: profile.linkedin,
    industry: profile.industry,
    teamSize: profile.teamSize,
    paymentVerified: profile.paymentVerified,
    averageRating: profile.averageRating,
    totalReviews: profile.totalReviews,
    tier: profile.tier,
    isPayoutReady: profile.isPayoutReady,
    publicSlug: profile.publicSlug,
    isPublicProfile: profile.isPublicProfile,
    privacySettings: profile.privacySettings,
  };
}
