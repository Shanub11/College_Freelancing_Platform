import { MutationCtx } from "../_generated/server";
import { Doc, Id } from "../_generated/dataModel";

/**
 * Order state machine.
 *
 * Every write to `orders.status` goes through `transitionOrder`, which checks
 * one table of allowed moves for the actor making the change. Moves that are
 * not in the table are rejected, so a party cannot skip escrow steps (deliver
 * on an unpaid or disputed order, escape a dispute with a revision request).
 *
 * `completed` and `cancelled` are final. Admin settlement and provider refund
 * webhooks may close any order that has not reached a final status yet; a
 * failed settlement on a final order is retried without changing the status.
 */

export type OrderStatus = Doc<"orders">["status"];

export type OrderActor =
  | "client"
  | "freelancer"
  | "admin"
  | "system"
  | "webhook";

/** How long a delivery waits for client review before auto-completion. */
export const AUTO_COMPLETE_DELAY_MS = 3 * 24 * 60 * 60 * 1000;
export const AUTO_COMPLETE_DELAY_DAYS = AUTO_COMPLETE_DELAY_MS / (24 * 60 * 60 * 1000);

const FINAL_STATUSES: ReadonlySet<string> = new Set(["completed", "cancelled"]);

/**
 * Legacy statuses map onto their current equivalents:
 * - `delivered` behaves like `submitted`
 * - `in_progress` behaves like `active`
 */
export function normalizeOrderStatus(status: string): string {
  if (status === "delivered") return "submitted";
  if (status === "in_progress") return "active";
  return status;
}

export function isFinalOrderStatus(status: string): boolean {
  return FINAL_STATUSES.has(normalizeOrderStatus(status));
}

const ALLOWED_MOVES: Record<
  string,
  Partial<Record<string, OrderActor[]>>
> = {
  pending_payment: {
    // Payment webhook captures the escrow.
    active: ["webhook"],
    // Checkout expiry job.
    cancelled: ["system"],
  },
  active: {
    submitted: ["freelancer"],
    disputed: ["client", "freelancer"],
    // Client cancels a late order, or the freelancer declines it before
    // delivery (escrow is refunded in both cases).
    cancelled: ["client", "freelancer"],
  },
  submitted: {
    // Client approves; auto-complete timer fires.
    completed: ["client", "system"],
    revision_requested: ["client"],
    disputed: ["client", "freelancer"],
  },
  revision_requested: {
    submitted: ["freelancer"],
    disputed: ["client", "freelancer"],
    cancelled: ["client"],
  },
  disputed: {
    // Admin dismisses the ticket and restores the previous working state.
    active: ["admin"],
    submitted: ["admin"],
    revision_requested: ["admin"],
    pending_payment: ["admin"],
  },
};

/**
 * True when `actor` may move an order from `fromStatus` to `toStatus`.
 * Admin settlement and provider refunds are allowed for any non-final order,
 * as requested for Piece 4.
 */
export function canTransitionOrder(
  fromStatus: string,
  toStatus: string,
  actor: OrderActor
): boolean {
  const from = normalizeOrderStatus(fromStatus);
  const to = normalizeOrderStatus(toStatus);
  if (from === to) return false;
  if (FINAL_STATUSES.has(from)) return false;
  if (actor === "admin" && (to === "completed" || to === "cancelled")) {
    return true;
  }
  if (actor === "webhook" && to === "cancelled") {
    return true;
  }
  const actors = ALLOWED_MOVES[from]?.[to];
  return actors ? actors.includes(actor) : false;
}

/**
 * Validates and applies a status change. Throws when the move is not allowed.
 * Callers that must not throw (webhooks) check `canTransitionOrder` first.
 */
export async function transitionOrder(
  ctx: MutationCtx,
  order: Pick<Doc<"orders">, "_id" | "status">,
  to: OrderStatus,
  actor: OrderActor
): Promise<void> {
  if (!canTransitionOrder(order.status, to, actor)) {
    throw new Error(
      `Cannot move order from "${order.status}" to "${to}" (${actor}).`
    );
  }
  // Store the canonical status: legacy "delivered" is written as "submitted".
  await ctx.db.patch(order._id, {
    status: normalizeOrderStatus(to) as OrderStatus,
  });
}

/** Returns the order's funded escrow payment, if one exists. */
export async function findFundedPayment(
  ctx: MutationCtx,
  orderId: Id<"orders">
) {
  const payments = await ctx.db
    .query("payments")
    .withIndex("by_orderId", (q) => q.eq("orderId", orderId))
    .collect();
  return payments.find((payment) => payment.status === "funded") ?? null;
}
