"use node";
import { v } from "convex/values";
import { action, internalAction } from "./_generated/server";
import { internal as internalApi } from "./_generated/api";
import Razorpay from "razorpay";
import { getAuthUserId } from "@convex-dev/auth/server";
import type * as adminHelpers from "./adminHelpers";
import type * as email from "./email";
import type * as payments from "./payments";
import type * as profiles from "./profiles";
import type { InternalReference } from "./lib/functionRefs";
import { SUSPENDED_ACCOUNT_MESSAGE } from "./lib/accountStatus";

declare const process: any;

const internal = internalApi as unknown as {
  adminHelpers: {
    checkIsAdminById: InternalReference<typeof adminHelpers.checkIsAdminById>;
  };
  email: {
    sendAdminAlert: InternalReference<typeof email.sendAdminAlert>;
  };
  profiles: {
    getSuspensionState: InternalReference<typeof profiles.getSuspensionState>;
  };
  payments: {
    claimEscrowRefund: InternalReference<typeof payments.claimEscrowRefund>;
    claimEscrowRelease: InternalReference<typeof payments.claimEscrowRelease>;
    createPaymentRecord: InternalReference<typeof payments.createPaymentRecord>;
    getFreelancerPayoutProfile: InternalReference<typeof payments.getFreelancerPayoutProfile>;
    getOrderAndFreelancer: InternalReference<typeof payments.getOrderAndFreelancer>;
    getPayment: InternalReference<typeof payments.getPayment>;
    getPaymentByOrderId: InternalReference<typeof payments.getPaymentByOrderId>;
    markAsRefunded: InternalReference<typeof payments.markAsRefunded>;
    markAsReleased: InternalReference<typeof payments.markAsReleased>;
    revertEscrowClaim: InternalReference<typeof payments.revertEscrowClaim>;
    saveFreelancerAccountId: InternalReference<typeof payments.saveFreelancerAccountId>;
    saveFreelancerPayoutOnboarding: InternalReference<typeof payments.saveFreelancerPayoutOnboarding>;
    setFreelancerPayoutStatus: InternalReference<typeof payments.setFreelancerPayoutStatus>;
  };
};

/**
 * Emails every configured operator (ADMIN_EMAILS). Alert delivery must never
 * break the payment flow that triggered it, so scheduling failures are logged
 * rather than thrown.
 */
async function alertOps(
  ctx: any,
  subject: string,
  summary: string,
  details?: string
): Promise<void> {
  try {
    await ctx.scheduler.runAfter(0, internal.email.sendAdminAlert, {
      subject,
      summary,
      details,
    });
  } catch (error) {
    console.error(`[ops alert] could not schedule "${subject}":`, error);
  }
}

async function assertCallerNotSuspended(ctx: any, userId: any): Promise<void> {
  const suspended = await ctx.runQuery(internal.profiles.getSuspensionState, {
    userId,
  });
  if (suspended) throw new Error(SUSPENDED_ACCOUNT_MESSAGE);
}

const DEFAULT_ROUTE_BUSINESS_MODEL =
  "Freelance student services provided through the CollegeGig marketplace.";

function createRazorpayClient(): Razorpay {
  if (!process.env.RAZORPAY_KEY_ID || !process.env.RAZORPAY_KEY_SECRET) {
    throw new Error("Razorpay API keys are missing. Please set RAZORPAY_KEY_ID and RAZORPAY_KEY_SECRET in Convex Dashboard.");
  }

  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID!,
    key_secret: process.env.RAZORPAY_KEY_SECRET!,
  });
}

/**
 * Shared private helper: executes the actual Razorpay transfer and marks
 * the payment as released. Called by BOTH completion paths below.
 * Keep this function free of path-specific logic — route-specific audit
 * logging or transfer overrides must live in the caller, not here.
 */
async function doReleaseEscrow(ctx: any, paymentId: any) {
  const payment = await ctx.runQuery(internal.payments.getPayment, {
    paymentId,
  });

  if (!payment) throw new Error("Payment not found");

  const { freelancerProfile, order } = await ctx.runQuery(internal.payments.getOrderAndFreelancer, {
    orderId: payment.orderId,
  });

  if (!freelancerProfile?.razorpayAccountId) {
    throw new Error("Freelancer has not connected a payout account");
  }

  if (!freelancerProfile.isPayoutReady) {
    throw new Error("Freelancer payout account is still pending Razorpay approval");
  }

  if (!order.freelancerPayout) {
    throw new Error("Freelancer payout is missing for this order");
  }

  // Claim the release before touching Razorpay. Only one caller can move the
  // payment out of `funded`, so a second completion path cannot pay twice.
  const claim = await ctx.runMutation(internal.payments.claimEscrowRelease, {
    paymentId,
  });

  if (!claim.claimed) {
    if (claim.reason === "already_released") {
      // The money already left; treat a duplicate completion as success.
      return null;
    }
    if (claim.reason === "release_in_progress") {
      await alertOps(
        ctx,
        "Escrow release already in progress",
        `Payment ${paymentId} is already in the releasing state; a second release was blocked.`,
        `Order ${order._id}. If the earlier Razorpay transfer completed but the payment row is still "releasing", reconcile it manually before retrying.`
      );
      throw new Error("This payout is already being processed. No second transfer was made.");
    }
    throw new Error(`Payment cannot be released (${claim.reason ?? "unknown reason"}).`);
  }

  const razorpay = createRazorpayClient();

  let transferId: string | undefined;
  try {
    const transfer: any = await razorpay.transfers.create({
      account: freelancerProfile.razorpayAccountId,
      amount: Math.round(order.freelancerPayout * 100),
      currency: "INR",
    });
    transferId = transfer?.id;
  } catch (error: any) {
    // Definite provider failure: no money moved, so the claim is released for
    // a later retry and operators are told the payout failed.
    await ctx.runMutation(internal.payments.revertEscrowClaim, {
      paymentId,
      from: "releasing",
    });
    await alertOps(
      ctx,
      "Escrow release failed",
      `Razorpay transfer failed for order ${order._id} (payment ${paymentId}).`,
      String(error?.error?.description ?? error?.message ?? error)
    );
    throw error;
  }

  try {
    await ctx.runMutation(internal.payments.markAsReleased, {
      paymentId,
      razorpayTransferId: transferId,
    });
  } catch (error) {
    // The transfer has already happened. Never revert the claim here: leaving
    // the row in `releasing` blocks a second payout until a human reconciles.
    await alertOps(
      ctx,
      "Escrow transferred but not recorded",
      `Razorpay transfer ${transferId ?? "(no id returned)"} was created for payment ${paymentId} but the payment row could not be marked released.`,
      String(error)
    );
    throw error;
  }
}

export const createRazorpayOrder = action({
  args: { orderId: v.id("orders") },
  returns: v.string(),
  handler: async (ctx, args) => {
    // Verify the caller is authenticated and is the order's client.
    // Without this check any logged-in user could create Razorpay orders for
    // arbitrary order IDs, causing orphaned payment records and Razorpay abuse.
    const callerId = await getAuthUserId(ctx);
    if (!callerId) throw new Error("Not authenticated");

    await assertCallerNotSuspended(ctx, callerId);

    // 1. Get the order details to ensure correct price
    const { order, freelancerProfile } = await ctx.runQuery(internal.payments.getOrderAndFreelancer, {
      orderId: args.orderId,
    });

    if (!order) throw new Error("Order not found");

    // Only the client who owns this order may initiate payment.
    if (order.clientId !== callerId) {
      throw new Error("Unauthorized: only the order's client can initiate payment.");
    }

    if (!freelancerProfile?.isPayoutReady) {
      throw new Error("This freelancer is still completing Razorpay payout verification. Please choose a payout-ready freelancer.");
    }

    // 2. Initialize Razorpay
    const razorpay = createRazorpayClient();

    try {
      // 3. Create order on Razorpay
      const razorpayOrder = await razorpay.orders.create({
        amount: Math.round(order.price * 100), // Amount in paise must be a strict integer
        currency: "INR",
        receipt: args.orderId,
      });

      // 4. Save the payment record in DB
      await ctx.runMutation(internal.payments.createPaymentRecord, {
        orderId: args.orderId,
        razorpayOrderId: razorpayOrder.id,
        amount: order.price,
      });

      return razorpayOrder.id;
    } catch (error: any) {
      console.error("Razorpay Error:", error);
      throw new Error(`Razorpay failed: ${JSON.stringify(error)}`);
    }
  },
});

// onboardFreelancer was removed — legacy action superseded by
// saveBankDetailsAndStartRouteOnboarding which includes full KYC data.
// No frontend code references this action.


export const releaseEscrow = action({
  args: { paymentId: v.id("payments") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Unauthorized");

    const payment = await ctx.runQuery(internal.payments.getPayment, {
      paymentId: args.paymentId,
    });

    if (!payment) throw new Error("Payment not found");

    const { freelancerProfile: _fp, order } = await ctx.runQuery(internal.payments.getOrderAndFreelancer, {
      orderId: payment.orderId,
    });

    const isAdmin = await ctx.runQuery(internal.adminHelpers.checkIsAdminById, {
      userId,
    });
    if (order.clientId !== userId && !isAdmin) {
      throw new Error("Unauthorized: only the client or an admin can release escrow");
    }

    await doReleaseEscrow(ctx, args.paymentId);
    return null;
  },
});

/**
 * Re-checks the freelancer's Razorpay Route account and stores the authoritative
 * status, so a completed onboarding does not leave the UI stuck on "pending".
 * The account is derived from the caller's own profile; there is no user id
 * argument to spoof.
 */
export const refreshPayoutStatus = action({
  args: {},
  returns: v.object({ status: v.string(), isPayoutReady: v.boolean() }),
  handler: async (ctx) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    await assertCallerNotSuspended(ctx, userId);

    const { profile } = await ctx.runQuery(
      internal.payments.getFreelancerPayoutProfile,
      { userId }
    );
    if (!profile) throw new Error("Profile not found");
    if (profile.userType !== "freelancer") {
      throw new Error("Only freelancers have payout onboarding");
    }
    if (!profile.razorpayAccountId) {
      throw new Error("Start payout onboarding before refreshing the status.");
    }

    const razorpay = createRazorpayClient();
    const account: any = await razorpay.accounts.fetch(profile.razorpayAccountId);
    const raw = String(account?.status ?? "").toLowerCase();
    const status: "activated" | "failed" | "pending" = raw.includes("activat")
      ? "activated"
      : raw.includes("fail") || raw.includes("reject") || raw.includes("suspend")
        ? "failed"
        : "pending";

    await ctx.runMutation(internal.payments.setFreelancerPayoutStatus, {
      userId,
      status,
    });

    return { status, isPayoutReady: status === "activated" };
  },
});

export const saveBankDetailsAndStartRouteOnboarding = action({
  args: {
    accountHolderName: v.string(),
    ifsc: v.string(),
    accountNumber: v.string(),
    stakeholderPhone: v.string(),
    stakeholderPan: v.string(),
  },
  returns: v.object({
    razorpayAccountId: v.string(),
    status: v.string(),
  }),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Not authenticated");

    await assertCallerNotSuspended(ctx, userId);

    const accountHolderName = args.accountHolderName.trim();
    const ifsc = args.ifsc.trim().toUpperCase();
    const accountNumber = args.accountNumber.replace(/\s+/g, "");
    const stakeholderPhone = args.stakeholderPhone.replace(/\D/g, "");
    const stakeholderPan = args.stakeholderPan.trim().toUpperCase();

    if (accountHolderName.length < 3 || accountHolderName.length > 120) {
      throw new Error("Account holder name must be between 3 and 120 characters.");
    }
    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) {
      throw new Error("Enter a valid 11-character IFSC code.");
    }
    if (!/^\d{5,35}$/.test(accountNumber)) {
      throw new Error("Enter a valid bank account number.");
    }
    if (!/^\d{8,15}$/.test(stakeholderPhone)) {
      throw new Error("Enter a valid phone number without country code.");
    }
    if (!/^[A-Z]{5}\d{4}[A-Z]$/.test(stakeholderPan)) {
      throw new Error("Enter a valid PAN.");
    }

    const { profile, user } = await ctx.runQuery(
      internal.payments.getFreelancerPayoutProfile,
      { userId }
    );

    if (!profile) throw new Error("Profile not found");
    if (profile.userType !== "freelancer") {
      throw new Error("Only freelancers can configure payout details");
    }
    if (!user?.email) {
      throw new Error("Your account email is required before payout onboarding can start.");
    }

    const razorpay = createRazorpayClient();
    const businessName = accountHolderName;
    const displayName = `${profile.firstName} ${profile.lastName}`.trim() || businessName;
    const accountPayload = {
      email: user.email,
      phone: stakeholderPhone,
      type: "route",
      legal_business_name: businessName,
      customer_facing_business_name: displayName,
      business_type: process.env.RAZORPAY_ROUTE_BUSINESS_TYPE || "individual",
      contact_name: displayName,
      profile: {
        category: process.env.RAZORPAY_ROUTE_CATEGORY || "education",
        subcategory: process.env.RAZORPAY_ROUTE_SUBCATEGORY || "e-learning",
        business_model: process.env.RAZORPAY_ROUTE_BUSINESS_MODEL || DEFAULT_ROUTE_BUSINESS_MODEL,
      },
      notes: {
        userId,
        platform: "CollegeGig",
      },
    };

    let accountId = profile.razorpayAccountId as string | undefined;
    try {
      if (accountId) {
        await razorpay.accounts.edit(accountId, accountPayload as any);
      } else {
        const account: any = await razorpay.accounts.create(accountPayload as any);
        accountId = account.id;
      }
      if (!accountId) {
        throw new Error("Razorpay did not return a linked account ID.");
      }

      let stakeholderId = profile.razorpayStakeholderId as string | undefined;
      const stakeholderPayload = {
        name: accountHolderName,
        email: user.email,
        phone: {
          primary: stakeholderPhone,
        },
        kyc: {
          pan: stakeholderPan,
        },
        relationship: {
          executive: true,
          director: true,
        },
        percentage_ownership: 100,
        notes: {
          userId,
          platform: "CollegeGig",
        },
      };

      if (!stakeholderId) {
        try {
          const stakeholders: any = await razorpay.stakeholders.all(accountId);
          stakeholderId = stakeholders?.items?.[0]?.id;
        } catch (error) {
          console.warn("Could not fetch existing Razorpay stakeholders:", error);
        }
      }

      if (stakeholderId) {
        await razorpay.stakeholders.edit(accountId, stakeholderId, stakeholderPayload as any);
      } else {
        const stakeholder: any = await razorpay.stakeholders.create(
          accountId,
          stakeholderPayload as any
        );
        stakeholderId = stakeholder.id;
      }

      let productId = profile.razorpayProductId as string | undefined;
      if (!productId) {
        const product: any = await razorpay.products.requestProductConfiguration(
          accountId,
          {
            product_name: "route",
            tnc_accepted: true,
          } as any
        );
        productId = product.id;
      }
      if (!productId) {
        throw new Error("Razorpay did not return a Route product ID.");
      }

      await razorpay.products.edit(
        accountId,
        productId,
        {
          settlements: {
            account_number: accountNumber,
            ifsc_code: ifsc,
            beneficiary_name: accountHolderName,
          },
          tnc_accepted: true,
        } as any
      );

      const status = "pending";

      await ctx.runMutation(internal.payments.saveFreelancerPayoutOnboarding, {
        userId,
        accountHolderName,
        ifsc,
        accountNumberLast4: accountNumber.slice(-4),
        razorpayAccountId: accountId,
        razorpayStakeholderId: stakeholderId,
        razorpayProductId: productId,
        status,
      });

      return {
        razorpayAccountId: accountId,
        status,
      };
    } catch (error: any) {
      if (accountId) {
        await ctx.runMutation(internal.payments.saveFreelancerPayoutOnboarding, {
          userId,
          accountHolderName,
          ifsc,
          accountNumberLast4: accountNumber.slice(-4),
          razorpayAccountId: accountId,
          status: "failed",
        });
      }

      await alertOps(
        ctx,
        "Payout onboarding failed",
        `Razorpay Route onboarding failed for user ${userId}.`,
        String(error?.error?.description ?? error?.message ?? error)
      );

      console.error("Razorpay Route onboarding failed:", error);
      const description =
        error?.error?.description ||
        error?.description ||
        error?.message ||
        "Razorpay Route onboarding failed.";
      throw new Error(description);
    }
  },
});

/**
 * DISPUTE PATH: Admin resolves a dispute in the freelancer's favour.
 * Calls the shared doReleaseEscrow helper. If dispute-specific logic is
 * ever added (partial release, different audit trail), add it HERE, not
 * in doReleaseEscrow or releaseEscrowForNormalCompletion.
 */
export const releaseEscrowForDispute = internalAction({
  args: { orderId: v.id("orders") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payment = await ctx.runQuery(internal.payments.getPaymentByOrderId, {
      orderId: args.orderId,
    });
    if (!payment) throw new Error("Payment not found for order");

    await doReleaseEscrow(ctx, payment._id);
    return null;
  },
});

/**
 * NORMAL COMPLETION PATH: Client approves delivered work (or auto-complete timer fires).
 * Calls the shared doReleaseEscrow helper. If normal-completion-specific logic is
 * ever added (e.g., rating prompt, loyalty rewards), add it HERE.
 */
export const releaseEscrowForNormalCompletion = internalAction({
  args: { orderId: v.id("orders") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payment = await ctx.runQuery(internal.payments.getPaymentByOrderId, {
      orderId: args.orderId,
    });
    if (!payment) throw new Error("Payment not found for order");

    await doReleaseEscrow(ctx, payment._id);
    return null;
  },
});

export const refundPaymentForDispute = internalAction({
  args: { orderId: v.id("orders") },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payment = await ctx.runQuery(internal.payments.getPaymentByOrderId, {
      orderId: args.orderId,
    });
    if (!payment) throw new Error("Payment not found for order");
    if (!payment.razorpayPaymentId) {
      throw new Error("Razorpay payment ID is missing; cannot issue refund");
    }

    // Same single-claim protocol as release: `funded -> refunding -> refunded`.
    const claim = await ctx.runMutation(internal.payments.claimEscrowRefund, {
      paymentId: payment._id,
    });

    if (!claim.claimed) {
      if (claim.reason === "already_refunded") return null;
      if (claim.reason === "refund_in_progress") {
        await alertOps(
          ctx,
          "Refund already in progress",
          `Payment ${payment._id} (order ${args.orderId}) is already being refunded; a duplicate refund was blocked.`
        );
        throw new Error("This refund is already being processed. No second refund was issued.");
      }
      throw new Error(`Payment cannot be refunded (${claim.reason ?? "unknown reason"}).`);
    }

    const razorpay = createRazorpayClient();

    let refundId: string | undefined;
    try {
      const refund: any = await razorpay.payments.refund(
        payment.razorpayPaymentId,
        {
          amount: Math.round(payment.amount * 100),
        } as any
      );
      refundId = refund?.id;
    } catch (error: any) {
      await ctx.runMutation(internal.payments.revertEscrowClaim, {
        paymentId: payment._id,
        from: "refunding",
      });
      await alertOps(
        ctx,
        "Escrow refund failed",
        `Razorpay refund failed for order ${args.orderId} (payment ${payment._id}).`,
        String(error?.error?.description ?? error?.message ?? error)
      );
      throw error;
    }

    try {
      await ctx.runMutation(internal.payments.markAsRefunded, {
        paymentId: payment._id,
        razorpayRefundId: refundId,
      });
    } catch (error) {
      // Refund already issued: leave `refunding` in place so nothing retries it.
      await alertOps(
        ctx,
        "Escrow refunded but not recorded",
        `Razorpay refund ${refundId ?? "(no id returned)"} was created for payment ${payment._id} but the row could not be marked refunded.`,
        String(error)
      );
      throw error;
    }

    return null;
  },
});
