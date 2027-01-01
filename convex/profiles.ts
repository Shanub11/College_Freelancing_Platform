import { v } from "convex/values";
import { query, mutation, internalQuery } from "./_generated/server";
import { getAuthUserId } from "@convex-dev/auth/server";
import { MutationCtx, QueryCtx } from "./_generated/server";
import { enforceRateLimit } from "./rateLimiter";
import { Doc, Id } from "./_generated/dataModel";
import { enforceModerationOnFields } from "./moderation";
import { internal } from "./_generated/api";
import { isBootstrapAdminUser } from "./lib/adminBootstrap";
import { signedFileUrl } from "./lib/fileAccess";
import { assertOwnsUpload } from "./lib/uploads";
import { assertPaymentsEnabled } from "./lib/paymentsGate";


type ProfilePortfolioItem = NonNullable<Doc<"profiles">["portfolioItems"]>[number];

/** Academic suffixes that count as a recognised college email domain. */
const RECOGNISED_COLLEGE_EMAIL_SUFFIXES = [
  ".ac.in",
  ".edu.in",
  ".edu",
  ".res.in",
];

function isRecognisedCollegeEmail(email: string): boolean {
  const domain = email.trim().toLowerCase().split("@").pop() ?? "";
  return RECOGNISED_COLLEGE_EMAIL_SUFFIXES.some((suffix) =>
    domain.endsWith(suffix)
  );
}

async function isAdminByUserId(ctx: QueryCtx | MutationCtx, userId: Id<"users">) {
  const profile = await ctx.db
    .query("profiles")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .unique();
  if (profile?.isAdmin === true) return true;

  const user = await ctx.db.get(userId);
  return isBootstrapAdminUser(user);
}

export const getCurrentProfile = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    if (!profile) return null;

    // Suspended accounts keep their login but lose marketplace access.
    if (profile.isSuspended === true) {
      throw new Error(
        "Your account has been suspended. Please contact support@collegegig.in if you believe this is a mistake."
      );
    }

    let portfolioItems = profile.portfolioItems || [];
    portfolioItems = await Promise.all(
      portfolioItems.map(async (item: ProfilePortfolioItem) => ({
        ...item,
        imageUrl: item.image ? await ctx.storage.getUrl(item.image) : null,
      }))
    );

    return {
      ...profile,
      portfolioItems,
      profilePictureUrl: profile.profilePicture ? await ctx.storage.getUrl(profile.profilePicture) : null,
    };
  },
});

/**
 * Server-side suspension flag for actions (which can only read through
 * queries). Returns false for a missing profile: the write paths reject
 * missing profiles on their own.
 */
export const getSuspensionState = internalQuery({
  args: { userId: v.id("users") },
  returns: v.boolean(),
  handler: async (ctx, args) => {
    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", args.userId))
      .unique();
    return profile?.isSuspended === true;
  },
});

export const createProfile = mutation({
  args: {
    userType: v.union(v.literal("freelancer"), v.literal("client")),
    firstName: v.string(),
    lastName: v.string(),
    bio: v.optional(v.string()),
    profilePicture: v.optional(v.id("_storage")),
    // Freelancer fields
    collegeName: v.optional(v.string()),
    collegeEmail: v.optional(v.string()),
    graduationYear: v.optional(v.number()),
    skills: v.optional(v.array(v.string())),
    portfolioItems: v.optional(
      v.array(
        v.object({
          id: v.string(),
          title: v.string(),
          description: v.string(),
          link: v.optional(v.string()),
          image: v.optional(v.id("_storage")),
        })
      )
    ),
    // Client fields
    company: v.optional(v.string()),
    identity: v.optional(v.string()),
    hiringPreferences: v.optional(v.array(v.string())),
    preferredCommunication: v.optional(v.string()),
    website: v.optional(v.string()),
    linkedin: v.optional(v.string()),
    industry: v.optional(v.string()),
    teamSize: v.optional(v.string()),
  },
  returns: v.id("profiles"),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    const fieldsToCheck = [
      { fieldName: "bio", value: args.bio || "" },
    ];
    await enforceModerationOnFields(ctx, userId as Id<"users">, fieldsToCheck);

    // Check if profile already exists
    const existing = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    if (existing) {
      throw new Error("Profile already exists");
    }

    // Admin status must NEVER be set by email pattern matching.
    // To grant admin access: go to Convex Dashboard → Data → profiles table →
    // find the user's profile document → manually set isAdmin: true and
    // userType: "admin" directly in the dashboard.
    // Every saved file must belong to this user.
    if (args.profilePicture) {
      await assertOwnsUpload(ctx, userId, args.profilePicture, "profile_image");
    }
    for (const item of args.portfolioItems ?? []) {
      if (item.image) {
        await assertOwnsUpload(ctx, userId, item.image, "profile_image");
      }
    }

    const userType = args.userType;

    // Password sign-ups start unverified; the signup mail (scheduled by the
    // auth callback) carries the link. OAuth sign-ups arrive verified. A
    // profile created after verification inherits that state.
    const signInAccounts = await ctx.db
      .query("authAccounts")
      .withIndex("userIdAndProvider", (q) => q.eq("userId", userId))
      .collect();
    const signsInWithOAuth = signInAccounts.some(
      (account) => account.provider !== "password"
    );
    const userRecord = await ctx.db.get(userId);
    const emailVerified =
      signsInWithOAuth || userRecord?.emailVerificationTime !== undefined;

    const profileId = await ctx.db.insert("profiles", {
      userId,
      userType: userType,
      firstName: args.firstName,
      lastName: args.lastName,
      bio: args.bio,
      profilePicture: args.profilePicture,
      collegeName: args.collegeName,
      collegeEmail: args.collegeEmail,
      graduationYear: args.graduationYear,
      skills: args.skills,
      portfolioItems: args.portfolioItems,
      company: args.company,
      identity: args.identity,
      hiringPreferences: args.hiringPreferences,
      preferredCommunication: args.preferredCommunication,
      website: args.website,
      linkedin: args.linkedin,
      industry: args.industry,
      teamSize: args.teamSize,
      emailVerified,
      isAdmin: false,
      isVerified: false,
      totalReviews: 0,
    });

    // Best-effort second trigger: the auth callback already queues the signup
    // mail, and the action itself is idempotent (it will not send a duplicate
    // while a link is in flight).
    if (!emailVerified) {
      await ctx.scheduler.runAfter(
        0,
        internal.emailVerificationActions.sendSignupVerification,
        { userId, providerType: "credentials" }
      );
    }

    // Log activity
    await ctx.db.insert("activityLogs", {
      action: "Profile Created",
      details: `New ${userType} profile created: ${args.firstName} ${args.lastName}`,
      userId,
      timestamp: Date.now(),
      relatedId: profileId,
    });

    return profileId;
  },
});

export const submitForVerification = mutation({
  args: {
    collegeName: v.string(),
    collegeEmail: v.string(),
    course: v.string(),
    department: v.string(),
    graduationYear: v.number(),
    studentId: v.id("_storage"),
    govtId: v.id("_storage"),
  },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    await enforceRateLimit(
      ctx,
      userId as Id<"users">,
      "verification_submit",
      1,
      7 * 24 * 60 * 60 * 1000,
      "You have already submitted a verification request recently. Please wait for it to be reviewed."
    );

    // Verify email was actually verified via OTP by this same user. Legacy
    // rows have no userId, so they are treated as not verified.
    const emailRecord = await ctx.db
      .query("emailVerifications")
      .withIndex("by_email", (q) =>
        q.eq("email", args.collegeEmail.trim().toLowerCase())
      )
      .first();

    if (
      !emailRecord ||
      !emailRecord.verified ||
      emailRecord.userId !== userId
    ) {
      throw new Error("College email has not been verified via OTP yet.");
    }

    const existingRequest = await ctx.db
      .query("verificationRequests")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .filter(q => q.eq(q.field("status"), "pending"))
      .first();

    if (existingRequest) {
      throw new Error("You already have a pending verification request.");
    }

    // IDs already saved on this user's profile or on an earlier verification
    // request stay valid; every other document must be owned by this user.
    const priorRequests = await ctx.db
      .query("verificationRequests")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .collect();
    const ownProfile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();
    const keptDocs = new Set<string>();
    if (ownProfile?.studentId) keptDocs.add(ownProfile.studentId);
    for (const request of priorRequests) {
      if (request.studentId) keptDocs.add(request.studentId);
      if (request.govtId) keptDocs.add(request.govtId);
    }
    if (!keptDocs.has(args.studentId)) {
      await assertOwnsUpload(ctx, userId, args.studentId, "verification_doc");
    }
    if (!keptDocs.has(args.govtId)) {
      await assertOwnsUpload(ctx, userId, args.govtId, "verification_doc");
    }

    const requestId = await ctx.db.insert("verificationRequests", {
      userId,
      status: "pending",
      unrecognisedDomain: !isRecognisedCollegeEmail(args.collegeEmail),
      ...args,
    });

    // Delete the verified OTP record after it is consumed so
    // stale rows don't accumulate in emailVerifications and the OTP cannot be replayed.
    await ctx.db.delete(emailRecord._id);

    // Log activity
    await ctx.db.insert("activityLogs", {
      action: "Verification Requested",
      details: `Verification requested by user`,
      userId,
      timestamp: Date.now(),
      relatedId: requestId,
    });

    return null;
  },
});


export const updateProfile = mutation({
  args: {
    firstName: v.optional(v.string()),
    lastName: v.optional(v.string()),
    bio: v.optional(v.string()),
    tagline: v.optional(v.string()),
    profilePicture: v.optional(v.id("_storage")),
    skills: v.optional(v.array(v.string())),
    portfolioItems: v.optional(
      v.array(
        v.object({
          id: v.string(),
          title: v.string(),
          description: v.string(),
          link: v.optional(v.string()),
          image: v.optional(v.id("_storage")),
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
  },
  returns: v.id("profiles"),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    // Explicitly block privileged fields from being set via this mutation.
    // While these fields are not in the args validator above (so they cannot come
    // from normal callers), this guard ensures that future careless additions to
    // the args schema cannot accidentally escalate privileges.
    // Admin status must ONLY be changed directly in the Convex Dashboard.
    const forbidden = ["isAdmin", "userType", "isVerified"] as const;
    for (const field of forbidden) {
      if (field in args) {
        throw new Error(`Field "${field}" cannot be updated via this mutation.`);
      }
    }

    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    if (!profile) throw new Error("Profile not found");

    const fieldsToCheck = [
      { fieldName: "bio", value: args.bio || "" },
      { fieldName: "company name", value: args.company || "" },
    ];

    if (args.portfolioItems) {
      for (const item of args.portfolioItems) {
        fieldsToCheck.push({
          fieldName: `portfolio item "${item.title}" description`,
          value: item.description
        });
        fieldsToCheck.push({
          fieldName: `portfolio item "${item.title}" link`,
          value: item.link || ""
        });
      }
    }
    // Files already saved on this profile stay valid even if they predate the
    // uploads table; any new file must be owned by this user.
    if (
      args.profilePicture !== undefined &&
      args.profilePicture !== profile.profilePicture
    ) {
      await assertOwnsUpload(ctx, userId, args.profilePicture, "profile_image");
    }
    if (args.portfolioItems !== undefined) {
      const keptImages = new Set<string>();
      if (profile.profilePicture) keptImages.add(profile.profilePicture);
      for (const item of profile.portfolioItems ?? []) {
        if (item.image) keptImages.add(item.image);
      }
      for (const item of args.portfolioItems) {
        if (item.image && !keptImages.has(item.image)) {
          await assertOwnsUpload(ctx, userId, item.image, "profile_image");
        }
      }
    }

    await enforceModerationOnFields(ctx, userId as Id<"users">, fieldsToCheck);

    const updates: Partial<Doc<"profiles">> = {};
    if (args.firstName !== undefined) updates.firstName = args.firstName;
    if (args.lastName !== undefined) updates.lastName = args.lastName;
    if (args.bio !== undefined) updates.bio = args.bio;
    if (args.tagline !== undefined) updates.tagline = args.tagline;
    if (args.profilePicture !== undefined) updates.profilePicture = args.profilePicture;
    if (args.skills !== undefined) updates.skills = args.skills;
    if (args.portfolioItems !== undefined) updates.portfolioItems = args.portfolioItems;
    if (args.company !== undefined) updates.company = args.company;
    if (args.identity !== undefined) updates.identity = args.identity;
    if (args.hiringPreferences !== undefined) updates.hiringPreferences = args.hiringPreferences;
    if (args.preferredCommunication !== undefined) updates.preferredCommunication = args.preferredCommunication;
    if (args.website !== undefined) {
      if (args.website && !/^https?:\/\/.+/.test(args.website.trim())) {
        throw new Error("Website must be a valid URL starting with http:// or https://");
      }
      updates.website = args.website.trim();
    }
    if (args.linkedin !== undefined) {
      if (args.linkedin && !/^https?:\/\/.+/.test(args.linkedin.trim())) {
        throw new Error("LinkedIn URL must start with http:// or https://");
      }
      updates.linkedin = args.linkedin.trim();
    }
    if (args.industry !== undefined) updates.industry = args.industry;
    if (args.teamSize !== undefined) updates.teamSize = args.teamSize;

    await ctx.db.patch(profile._id, updates);

    // Log activity
    await ctx.db.insert("activityLogs", {
      action: "Profile Updated",
      details: `Profile updated for ${profile.firstName} ${profile.lastName}`,
      userId,
      timestamp: Date.now(),
      relatedId: profile._id,
    });

    return profile._id;
  },
});

export const saveBankDetails = mutation({
  args: {
    accountHolderName: v.string(),
    ifsc: v.string(),
    accountNumber: v.string(),
  },
  returns: v.id("profiles"),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    assertPaymentsEnabled();

    const accountHolderName = args.accountHolderName.trim();
    const ifsc = args.ifsc.trim().toUpperCase();
    const accountNumber = args.accountNumber.replace(/\s+/g, "");

    if (accountHolderName.length < 3 || accountHolderName.length > 120) {
      throw new Error("Account holder name must be between 3 and 120 characters.");
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      throw new Error("Enter a valid 11-character IFSC code.");
    }
    if (!/^\d{5,35}$/.test(accountNumber)) {
      throw new Error("Enter a valid bank account number.");
    }

    const profile = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .unique();

    if (!profile) throw new Error("Profile not found");

    await ctx.db.patch(profile._id, {
      bankAccountHolderName: accountHolderName,
      bankIfsc: ifsc,
      bankAccountLast4: accountNumber.slice(-4),
      bankDetailsUpdatedAt: Date.now(),
      isPayoutReady: false,
      payoutOnboardingStatus: "pending",
    });

    await ctx.db.insert("activityLogs", {
      action: "Bank Details Updated",
      details: `Bank payout metadata updated for ${profile.firstName} ${profile.lastName}`,
      userId,
      timestamp: Date.now(),
      relatedId: profile._id,
    });

    return profile._id;
  },
});

export const checkIsAdmin = query({
  args: {},
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return false;
    return await isAdminByUserId(ctx, userId);
  },
});

export const getPendingVerifications = query({
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("You are not authorized to perform this action.");
    const isAdmin = await isAdminByUserId(ctx, userId);
    if (!isAdmin) {
      throw new Error("You are not authorized to perform this action.");
    }

    const requests = await ctx.db
      .query("verificationRequests")
      .withIndex("by_status", (q) => q.eq("status", "pending"))
      .take(100);

    // Enrich requests with profile information
    return Promise.all(
      requests.map(async (request) => {
        const profile = await ctx.db
          .query("profiles")
          .withIndex("by_user", (q) => q.eq("userId", request.userId))
          .unique();

        // KYC documents are private: the admin above is the only caller, and
        // even they get a short-lived signed link instead of the permanent
        // storage URL.
        const studentIdUrl = request.studentId
          ? await signedFileUrl(request.studentId)
          : null;
        const govtIdUrl = request.govtId
          ? await signedFileUrl(request.govtId)
          : null;

        return {
          ...request,
          profileId: profile?._id, // Pass profileId to the frontend
          profileName: profile?.firstName + " " + profile?.lastName,
          studentIdUrl,
          govtIdUrl,
        };
      })
    );
  },
});

export const approveVerification = mutation({
  args: {
    requestId: v.id("verificationRequests"),
    profileId: v.id("profiles"),
  },
  returns: v.null(),
  handler: async (ctx, { requestId, profileId }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("You are not authorized to perform this action.");
    const isAdmin = await isAdminByUserId(ctx, userId);
    if (!isAdmin) {
      throw new Error("You are not authorized to perform this action.");
    }

    // Update profile to be verified
    await ctx.db.patch(profileId, { isVerified: true });

    // Update request status
    await ctx.db.patch(requestId, { status: "approved" });

    // Notify the applicant in-app and by email.
    const verification = await ctx.db.get(requestId);
    const applicant = await ctx.db
      .query("profiles")
      .withIndex("by_user", (q) => q.eq("userId", verification!.userId))
      .unique();
    if (verification) {
      await ctx.db.insert("notifications", {
        userId: verification.userId,
        type: "verification_decision",
        message: "Your student verification was approved. You now have a verified badge.",
        isRead: false,
        link: "/dashboard?tab=verification",
      });
      const applicantUser = await ctx.db.get(verification.userId);
      if (applicantUser?.email) {
        await ctx.scheduler.runAfter(
          0,
          internal.email.sendVerificationDecisionEmail,
          {
            toEmail: applicantUser.email,
            toName: applicant
              ? `${applicant.firstName} ${applicant.lastName}`
              : applicantUser.email,
            approved: true,
          }
        );
      }
    }

    // Log activity
    const adminId = await getAuthUserId(ctx);
    if (adminId) {
      await ctx.db.insert("activityLogs", {
        action: "Verification Approved",
        details: `Verification approved for profile ${profileId}`,
        userId: adminId,
        timestamp: Date.now(),
        relatedId: requestId,
      });
    }

    return null;
  },
});

export const rejectVerification = mutation({
  args: {
    requestId: v.id("verificationRequests"),
    adminNotes: v.optional(v.string()),
  },
  returns: v.null(),
  handler: async (ctx, { requestId, adminNotes }) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("You are not authorized to perform this action.");
    const isAdmin = await isAdminByUserId(ctx, userId);
    if (!isAdmin) {
      throw new Error("You are not authorized to perform this action.");
    }

    const existing = await ctx.db.get(requestId);
    if (!existing) throw new Error("Verification request not found.");
    if (existing.status !== "pending") {
      throw new Error("This verification request has already been reviewed.");
    }

    // A rejection ends the KYC review: the uploaded IDs are deleted from
    // storage instead of lingering behind a (formerly permanent) URL. The
    // applicant re-uploads on their next attempt.
    await ctx.db.patch(requestId, {
      status: "rejected",
      adminNotes,
      studentId: undefined,
      govtId: undefined,
    });
    for (const storageId of [existing.studentId, existing.govtId]) {
      if (!storageId) continue;
      try {
        await ctx.storage.delete(storageId);
      } catch (error) {
        // The review outcome must not fail because a file was already gone.
        console.error("[verification] could not delete rejected document:", error);
      }
    }

    const rejected = await ctx.db.get(requestId);
    if (rejected) {
      const applicant = await ctx.db
        .query("profiles")
        .withIndex("by_user", (q) => q.eq("userId", rejected.userId))
        .unique();
      await ctx.db.insert("notifications", {
        userId: rejected.userId,
        type: "verification_decision",
        message: "Your student verification was not approved. Check your email for details.",
        isRead: false,
        link: "/dashboard?tab=verification",
      });
      const applicantUser = await ctx.db.get(rejected.userId);
      if (applicantUser?.email) {
        await ctx.scheduler.runAfter(
          0,
          internal.email.sendVerificationDecisionEmail,
          {
            toEmail: applicantUser.email,
            toName: applicant
              ? `${applicant.firstName} ${applicant.lastName}`
              : applicantUser.email,
            approved: false,
            adminNotes,
          }
        );
      }
    }

    // Log activity
    const adminId = await getAuthUserId(ctx);
    if (adminId) {
      await ctx.db.insert("activityLogs", {
        action: "Verification Rejected",
        details: `Verification rejected for request ${requestId}`,
        userId: adminId,
        timestamp: Date.now(),
        relatedId: requestId,
      });
    }

    return null;
  },
});

export const getVerificationStatus = query({
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) return null;

    return await ctx.db
      .query("verificationRequests")
      .withIndex("by_user", (q) => q.eq("userId", userId))
      .order("desc")
      .first();
  },
});

export const generateUploadUrl = mutation({
  args: {},
  returns: v.string(),
  handler: async (ctx) => {
    // SECURITY: Only authenticated users may generate upload URLs.
    // Without this check any anonymous caller could dump files into
    // Convex storage (billed to the project owner).
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");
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
