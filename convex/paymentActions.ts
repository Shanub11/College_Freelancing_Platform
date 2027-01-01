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
import { computeFreelancerPayout } from "./lib/fees";
import { assertPaymentsEnabled } from "./lib/paymentsGate";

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
  paymentActions: {
    // Self-references used by the admin reconciliation action.
    refundPaymentForDispute: any;
    settleDisputePartially: any;
  };
  payments: {
    claimEscrowRefund: InternalReference<typeof payments.claimEscrowRefund>;
    logSettlementReconcile: InternalReference<typeof payments.logSettlementReconcile>;
    claimEscrowRelease: InternalReference<typeof payments.claimEscrowRelease>;
    createPaymentRecord: InternalReference<typeof payments.createPaymentRecord>;
    getFreelancerPayoutProfile: InternalReference<typeof payments.getFreelancerPayoutProfile>;
    getOrderAndFreelancer: InternalReference<typeof payments.getOrderAndFreelancer>;
    getPayment: InternalReference<typeof payments.getPayment>;
    getPaymentByOrderId: InternalReference<typeof payments.getPaymentByOrderId>;
    listPaymentsForOrder: InternalReference<typeof payments.listPaymentsForOrder>;
    listStalePendingPayments: InternalReference<typeof payments.listStalePendingPayments>;
    markAsFunded: InternalReference<typeof payments.markAsFunded>;
    markPaymentReconciled: InternalReference<typeof payments.markPaymentReconciled>;
    markAsPartiallySettled: InternalReference<typeof payments.markAsPartiallySettled>;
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

  // A Razorpay Route transfer is always linked to the original payment, so a
  // missing provider payment id means the escrow cannot be moved at all.
  // Refuse before claiming, otherwise the row would sit in `releasing`.
  if (!payment.razorpayPaymentId) {
    throw new Error("Razorpay payment ID is missing; cannot transfer the escrow.");
  }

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
    // Razorpay Route requires transfers to be created *from the captured
    // payment* (`POST /payments/:id/transfers`). The old `transfers.create`
    // call used the direct-transfer endpoint without a payment id and would
    // have failed every payout after the order was already completed.
    const transfer: any = await razorpay.payments.transfer(
      payment.razorpayPaymentId,
      {
        transfers: [
          {
            account: freelancerProfile.razorpayAccountId,
            amount: Math.round(order.freelancerPayout * 100),
            currency: "INR",
          },
        ],
      }
    );
    transferId = transfer?.items?.[0]?.id;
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

    assertPaymentsEnabled();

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

    if (order.deletedAt) throw new Error("This order has been deleted.");

    // Only an order that is still waiting for its first payment may checkout.
    // Without this a client could pay for an order that is already active,
    // completed or refunded and create a second charge against it.
    if (order.status !== "pending_payment") {
      throw new Error("This order is not awaiting payment. Refresh the page to see its current state.");
    }

    // A retry may leave several `pending` checkout rows, but once any payment
    // has been captured or is settling, a new checkout must be refused.
    const existingPayments = await ctx.runQuery(
      internal.payments.listPaymentsForOrder,
      { orderId: args.orderId }
    );
    if (
      existingPayments.some(
        (row: any) => row.status !== "pending" && row.status !== "failed"
      )
    ) {
      throw new Error("A payment for this order is already being processed.");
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

    assertPaymentsEnabled();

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

    let accountId = profile.razorpayAccountId;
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

      let stakeholderId = profile.razorpayStakeholderId;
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

      let productId = profile.razorpayProductId;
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
      intent: "refund",
      refundedAmount: payment.amount,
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

/**
 * DISPUTE PATH: split escrow.
 *
 * Refunds `refundAmount` rupees to the client and transfers the freelancer's
 * share of the remaining value, using the same fee helper as a normal release
 * (10% platform fee on the unrefunded part, never hardcoded here). Both legs
 * reuse the existing single-claim protocol:
 *
 *   funded -> refunding -> partially_settled
 *
 * The claim blocks a second refund/transfer pair. The refund runs first; if the
 * transfer then fails the payment deliberately stays in `refunding` (a retry
 * would refund the client twice) and operators are alerted with the refund id
 * so they can reconcile.
 *
 * The caller (`disputes.resolveDispute`) only schedules this for a strictly
 * partial amount on a funded payment; zero and >= total are routed to the full
 * release/refund paths instead.
 */
export const settleDisputePartially = internalAction({
  args: { orderId: v.id("orders"), refundAmount: v.number() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payment = await ctx.runQuery(internal.payments.getPaymentByOrderId, {
      orderId: args.orderId,
    });
    if (!payment) throw new Error("Payment not found for order");
    // Idempotent: the split was already executed for this payment.
    if (payment.status === "partially_settled") return null;
    if (!payment.razorpayPaymentId) {
      throw new Error("Razorpay payment ID is missing; cannot issue refund");
    }

    const refundAmount = Math.round(args.refundAmount);
    if (
      !Number.isFinite(refundAmount) ||
      refundAmount <= 0 ||
      refundAmount >= payment.amount
    ) {
      throw new Error(
        "A partial settlement needs a refund above zero and below the order total."
      );
    }

    const { freelancerProfile, order } = await ctx.runQuery(
      internal.payments.getOrderAndFreelancer,
      { orderId: args.orderId }
    );
    if (!freelancerProfile?.razorpayAccountId) {
      throw new Error("Freelancer has not connected a payout account");
    }
    if (!freelancerProfile.isPayoutReady) {
      throw new Error("Freelancer payout account is still pending Razorpay approval");
    }

    const releasedAmount = computeFreelancerPayout(payment.amount - refundAmount);

    const claim = await ctx.runMutation(internal.payments.claimEscrowRefund, {
      paymentId: payment._id,
      intent: "partial",
      refundedAmount: refundAmount,
      releasedAmount,
    });
    if (!claim.claimed) {
      if (claim.reason === "refund_in_progress") {
        await alertOps(
          ctx,
          "Partial settlement already in progress",
          `Payment ${payment._id} (order ${args.orderId}) is already being refunded; a duplicate settlement was blocked.`
        );
        throw new Error(
          "This settlement is already being processed. No second refund was issued."
        );
      }
      throw new Error(
        `Payment cannot be partially settled (${claim.reason ?? "unknown reason"}).`
      );
    }

    const razorpay = createRazorpayClient();

    // Order matters: Razorpay refuses to create a transfer once a refund has
    // been initiated on that payment. Transfer the freelancer's share first,
    // then refund the client from the platform balance.
    let transferId: string | undefined;
    try {
      const transfer: any = await razorpay.payments.transfer(
        payment.razorpayPaymentId,
        {
          transfers: [
            {
              account: freelancerProfile.razorpayAccountId,
              amount: Math.round(releasedAmount * 100),
              currency: "INR",
            },
          ],
        }
      );
      transferId = transfer?.items?.[0]?.id;
    } catch (error: any) {
      // No money moved: release the claim so the settlement can be retried.
      await ctx.runMutation(internal.payments.revertEscrowClaim, {
        paymentId: payment._id,
        from: "refunding",
      });
      await alertOps(
        ctx,
        "Dispute transfer failed",
        `Razorpay transfer of ₹${releasedAmount} failed for order ${args.orderId} (payment ${payment._id}).`,
        String(error?.error?.description ?? error?.message ?? error)
      );
      throw error;
    }

    let refundId: string | undefined;
    try {
      const refund: any = await razorpay.payments.refund(payment.razorpayPaymentId, {
        amount: Math.round(refundAmount * 100),
        // `reverse_all: 0` keeps the freelancer's transfer intact; the refund
        // is paid from the platform balance (which retains the fee).
        reverse_all: 0,
      } as any);
      refundId = refund?.id;
    } catch (error: any) {
      // The transfer already happened. Reverting to `funded` would let a retry
      // transfer a second time, so the payment stays in `refunding` until a
      // human reconciles it against Razorpay.
      await alertOps(
        ctx,
        "Partial settlement transferred but refund failed",
        `Transfer ${transferId ?? "(no id returned)"} of ₹${releasedAmount} succeeded for order ${order._id} but the refund of ₹${refundAmount} failed. Payment ${payment._id} is left in "refunding".`,
        String(error?.error?.description ?? error?.message ?? error)
      );
      throw error;
    }

    try {
      await ctx.runMutation(internal.payments.markAsPartiallySettled, {
        paymentId: payment._id,
        refundedAmount: refundAmount,
        releasedAmount,
        razorpayRefundId: refundId,
        razorpayTransferId: transferId,
      });
    } catch (error) {
      // Both Razorpay operations happened; leaving `refunding` blocks a retry.
      await alertOps(
        ctx,
        "Partial settlement executed but not recorded",
        `Refund ${refundId ?? "(no id)"} and transfer ${transferId ?? "(no id)"} were created for payment ${payment._id} but the row could not be marked partially settled.`,
        String(error)
      );
      throw error;
    }

    return null;
  },
});

/**
 * Refunds a capture that must not be kept: a duplicate charge for an order
 * that is already funded, or money taken for an order that was cancelled or
 * expired before the webhook arrived.
 *
 * The caller (`payments.markAsFunded`) has already moved the row to
 * `refunding`, which blocks both a release and a second refund. If Razorpay
 * fails here the row deliberately stays in `refunding` and operators are
 * alerted: retrying automatically could double-refund the client.
 */
export const refundUnappliedCapture = internalAction({
  args: { paymentId: v.id("payments"), reason: v.string() },
  returns: v.null(),
  handler: async (ctx, args) => {
    const payment = await ctx.runQuery(internal.payments.getPayment, {
      paymentId: args.paymentId,
    });
    if (!payment) throw new Error("Payment not found");
    if (payment.status === "refunded") return null;
    if (payment.status !== "refunding") {
      throw new Error(
        `Payment ${args.paymentId} is not awaiting a capture refund (status: ${payment.status}).`
      );
    }
    if (!payment.razorpayPaymentId) {
      await alertOps(
        ctx,
        "Unapplied capture has no payment id",
        `Payment ${args.paymentId} was flagged for refund (${args.reason}) but has no Razorpay payment id.`
      );
      throw new Error("Razorpay payment ID is missing; cannot refund the capture.");
    }

    const razorpay = createRazorpayClient();

    let refundId: string | undefined;
    try {
      const refund: any = await razorpay.payments.refund(payment.razorpayPaymentId, {
        amount: Math.round(payment.amount * 100),
      } as any);
      refundId = refund?.id;
    } catch (error: any) {
      // The row stays in `refunding` on purpose: no release and no second
      // refund can run until a human reconciles this against Razorpay.
      await alertOps(
        ctx,
        "Capture refund failed — manual reconciliation required",
        `Payment ${args.paymentId} (${args.reason}) could not be refunded. Razorpay payment ${payment.razorpayPaymentId}.`,
        String(error?.error?.description ?? error?.message ?? error)
      );
      throw error;
    }

    await ctx.runMutation(internal.payments.markAsRefunded, {
      paymentId: payment._id,
      razorpayRefundId: refundId,
    });

    await alertOps(
      ctx,
      "Duplicate/unapplied payment refunded",
      `Payment ${args.paymentId} was refunded (${args.reason}). Refund ${refundId ?? "(no id returned)"}.`
    );

    return null;
  },
});

/**
 * A stuck settlement is only reconciled after this long, so an admin cannot
 * race a call that is still in flight.
 */
const STUCK_RECONCILE_THRESHOLD_MS = 10 * 60 * 1000;

async function razorpayGet(path: string): Promise<any> {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;
  if (!keyId || !keySecret) {
    throw new Error("Razorpay API keys are missing; cannot read provider state.");
  }

  const auth = btoa(`${keyId}:${keySecret}`);
  const response = await fetch(`https://api.razorpay.com/v1${path}`, {
    headers: { Authorization: `Basic ${auth}` },
  });
  if (!response.ok) {
    throw new Error(
      `Razorpay ${path} failed (${response.status}): ${await response.text()}`
    );
  }
  return response.json();
}

/**
 * Scheduled reconciliation for old `pending` and `failed` payments. It asks
 * Razorpay what happened to the order and passes any captured payment through
 * the existing `markAsFunded` checks (amount, currency, order state,
 * idempotency). It never starts a refund or a transfer itself; `markAsFunded`
 * keeps its own existing handling for captures that must not be applied.
 *
 * Only rows created in the last 7 days are sent to Razorpay, at most 50 per
 * run. Every handled row gets `lastReconciledAt`, including rows skipped as
 * too old, so the job rotates through the whole queue.
 *
 * Safe to run twice: a funded row is no longer pending/failed, and
 * `markAsFunded` ignores a row that has already moved on.
 */
const RECONCILE_PROVIDER_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export const reconcilePendingPayments = internalAction({
  args: { olderThanMinutes: v.optional(v.number()) },
  returns: v.object({
    checked: v.number(),
    captured: v.number(),
    skippedOld: v.number(),
  }),
  handler: async (ctx, args) => {
    const candidates = await ctx.runQuery(
      internal.payments.listStalePendingPayments,
      { olderThanMinutes: args.olderThanMinutes }
    );

    let checked = 0;
    let capturedCount = 0;
    let skippedOld = 0;

    for (const payment of candidates.slice(0, 50)) {
      try {
        if (
          Date.now() - payment._creationTime >
          RECONCILE_PROVIDER_MAX_AGE_MS
        ) {
          skippedOld += 1;
        } else {
          checked += 1;
          try {
            const result = await razorpayGet(
              `/orders/${payment.razorpayOrderId}/payments`
            );
            const captured = (result.items ?? []).find(
              (item: any) => item?.status === "captured"
            );
            if (captured) {
              await ctx.runMutation(internal.payments.markAsFunded, {
                razorpayOrderId: payment.razorpayOrderId,
                razorpayPaymentId:
                  typeof captured.id === "string" ? captured.id : undefined,
                amount:
                  typeof captured.amount === "number"
                    ? captured.amount
                    : undefined,
                currency:
                  typeof captured.currency === "string"
                    ? captured.currency
                    : undefined,
              });
              capturedCount += 1;
            }
          } catch (error) {
            console.error(
              `[Reconcile] Could not reconcile payment ${payment._id}:`,
              error
            );
          }
        }
      } finally {
        // Mark every handled row, including rows skipped as too old and rows
        // whose provider check failed, so the queue keeps rotating.
        try {
          await ctx.runMutation(internal.payments.markPaymentReconciled, {
            paymentId: payment._id,
          });
        } catch (error) {
          console.error(
            `[Reconcile] Could not record lastReconciledAt for payment ${payment._id}:`,
            error
          );
        }
      }
    }

    return { checked, captured: capturedCount, skippedOld };
  },
});

/**
 * Admin reconciliation for a payment stuck in `releasing` or `refunding`.
 *
 * The provider is the source of truth: an existing transfer/refund is recorded
 * instead of repeating it, and only when nothing moved is the operation
 * retried. A split settlement with exactly one leg already moved is left to a
 * human, because Razorpay refuses transfers once a refund exists.
 */
export const adminReconcileStuckPayment = action({
  args: {
    paymentId: v.id("payments"),
    // "complete" finishes the intended settlement; "reverse" refunds a stuck
    // release instead, but only when no transfer actually reached Razorpay.
    mode: v.optional(v.union(v.literal("complete"), v.literal("reverse"))),
  },
  returns: v.object({ outcome: v.string(), message: v.string() }),
  handler: async (ctx, args) => {
    const userId = await getAuthUserId(ctx);
    if (!userId) throw new Error("Unauthorized");

    const isAdmin = await ctx.runQuery(
      internal.adminHelpers.checkIsAdminById,
      { userId }
    );
    if (!isAdmin) {
      throw new Error("Access denied: admin privileges required.");
    }

    const payment = await ctx.runQuery(internal.payments.getPayment, {
      paymentId: args.paymentId,
    });
    if (!payment) throw new Error("Payment not found");

    const status = payment.status as string;
    if (status !== "releasing" && status !== "refunding") {
      return {
        outcome: "nothing_to_do",
        message: `Payment is ${status}; nothing is stuck.`,
      };
    }

    const since = payment.statusUpdatedAt ?? payment._creationTime;
    if (Date.now() - since < STUCK_RECONCILE_THRESHOLD_MS) {
      return {
        outcome: "too_recent",
        message: "This settlement is still recent. Wait a few minutes before reconciling.",
      };
    }

    if (!payment.razorpayPaymentId) {
      await alertOps(
        ctx,
        "Stuck payment has no provider id",
        `Payment ${payment._id} (${status}) has no Razorpay payment id and cannot be reconciled automatically.`
      );
      throw new Error("Razorpay payment ID is missing; reconcile this manually in Razorpay.");
    }

    const rzpPaymentId = payment.razorpayPaymentId;
    let outcome = "no_change";
    let message = "";

    if (status === "releasing") {
      const transfers = await razorpayGet(`/payments/${rzpPaymentId}/transfers`);
      const existing = (transfers.items ?? []).find(
        (transfer: any) =>
          transfer.status !== "failed" && transfer.status !== "reversed"
      );

      if (existing) {
        if (args.mode === "reverse") {
          await alertOps(
            ctx,
            "Stuck release cannot be reversed automatically",
            `Payment ${payment._id} already has transfer ${existing.id}; reverse it in the Razorpay dashboard.`
          );
          outcome = "manual_required";
          message = `Transfer ${existing.id} already happened. Reverse it in Razorpay before refunding.`;
        } else {
          await ctx.runMutation(internal.payments.markAsReleased, {
            paymentId: payment._id,
            razorpayTransferId: existing.id,
          });
          outcome = "released";
          message = `Transfer ${existing.id} already existed; the payment is now marked released.`;
        }
      } else if (args.mode === "reverse") {
        await ctx.runMutation(internal.payments.revertEscrowClaim, {
          paymentId: payment._id,
          from: "releasing",
        });
        await ctx.runAction(internal.paymentActions.refundPaymentForDispute, {
          orderId: payment.orderId,
        });
        outcome = "refunded_instead";
        message = "No transfer existed; the escrow was refunded to the client instead.";
      } else {
        await ctx.runMutation(internal.payments.revertEscrowClaim, {
          paymentId: payment._id,
          from: "releasing",
        });
        await doReleaseEscrow(ctx, payment._id);
        outcome = "release_retried";
        message = "No transfer existed; the payout was retried.";
      }
    } else {
      const refunds = await razorpayGet(`/payments/${rzpPaymentId}/refunds`);
      const items: any[] = refunds.items ?? [];
      const existingRefund = items.find(
        (refund) => refund.status === "processed" || refund.status === "pending"
      );

      if (payment.settlementIntent === "partial") {
        const refundAmount =
          payment.pendingRefundedAmount ??
          payment.refundedAmount ??
          Math.round((existingRefund?.amount ?? 0) / 100);
        const releasedAmount =
          payment.pendingReleasedAmount ??
          payment.releasedAmount ??
          computeFreelancerPayout(payment.amount - refundAmount);

        const transfers = await razorpayGet(`/payments/${rzpPaymentId}/transfers`);
        const existingTransfer = (transfers.items ?? []).find(
          (transfer: any) =>
            transfer.status !== "failed" && transfer.status !== "reversed"
        );

        if (existingTransfer && existingRefund) {
          await ctx.runMutation(internal.payments.markAsPartiallySettled, {
            paymentId: payment._id,
            refundedAmount: refundAmount,
            releasedAmount,
            razorpayRefundId: existingRefund.id,
            razorpayTransferId: existingTransfer.id,
          });
          outcome = "partially_settled";
          message = "Both legs already existed; the split settlement was recorded.";
        } else if (!existingTransfer && !existingRefund) {
          await ctx.runMutation(internal.payments.revertEscrowClaim, {
            paymentId: payment._id,
            from: "refunding",
          });
          await ctx.runAction(
            internal.paymentActions.settleDisputePartially,
            { orderId: payment.orderId, refundAmount }
          );
          outcome = "partial_retried";
          message = "Neither leg existed; the split settlement was retried.";
        } else {
          await alertOps(
            ctx,
            "Partial settlement needs manual reconciliation",
            `Payment ${payment._id} has ${existingTransfer ? "a transfer" : "no transfer"} and ${existingRefund ? "a refund" : "no refund"}. Razorpay refuses transfers after a refund, so finish this in the Razorpay dashboard.`
          );
          outcome = "manual_required";
          message =
            "Only one leg moved. Finish the missing leg in the Razorpay dashboard, then reconcile there.";
        }
      } else if (existingRefund) {
        await ctx.runMutation(internal.payments.markAsRefunded, {
          paymentId: payment._id,
          razorpayRefundId: existingRefund.id,
        });
        outcome = "refunded";
        message = `Refund ${existingRefund.id} already existed; the payment is now marked refunded.`;
      } else {
        await ctx.runMutation(internal.payments.revertEscrowClaim, {
          paymentId: payment._id,
          from: "refunding",
        });
        await ctx.runAction(internal.paymentActions.refundPaymentForDispute, {
          orderId: payment.orderId,
        });
        outcome = "refund_retried";
        message = "No refund existed; the refund was retried.";
      }
    }

    await ctx.runMutation(internal.payments.logSettlementReconcile, {
      adminId: userId,
      paymentId: payment._id,
      outcome,
      details: message,
    });

    return { outcome, message };
  },
});
