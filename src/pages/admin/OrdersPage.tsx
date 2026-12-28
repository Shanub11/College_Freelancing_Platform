import { useState } from "react";
import { useQuery, useMutation, useAction } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { toast } from "sonner";

/**
 * Payments claimed for a payout/refund that never reached a terminal state.
 * The action asks Razorpay what actually happened before retrying, so a human
 * can finish a crashed settlement without touching the database.
 */
function StuckSettlements() {
  const stuck = useQuery(api.payments.getStuckPayments, {});
  const reconcile = useAction(api.paymentActions.adminReconcileStuckPayment);
  const [busy, setBusy] = useState<string | null>(null);

  if (!stuck || stuck.length === 0) return null;

  const run = async (paymentId: any, mode: "complete" | "reverse" = "complete") => {
    setBusy(paymentId);
    try {
      const result = await reconcile({ paymentId, mode });
      toast.success(result.message);
    } catch (err: any) {
      toast.error(err.message || "Could not reconcile this payment.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="card mb-4 p-5 sm:p-6">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="section-title">Stuck settlements</h3>
          <p className="section-note mt-0.5">
            Claimed for a release or refund but not completed. Reconcile checks
            Razorpay before retrying so money is never moved twice.
          </p>
        </div>
        <span className="badge-warning">{stuck.length} stuck</span>
      </div>
      <div className="space-y-2">
        {stuck.map((payment: any) => (
          <div
            key={payment._id}
            className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-ink-200 p-3 dark:border-dark-border"
          >
            <div className="min-w-0">
              <p className="truncate text-[0.875rem] font-medium text-ink-900 dark:text-ink-50">
                {payment.orderTitle} · ₹{payment.amount.toLocaleString("en-IN")}
              </p>
              <p className="mt-0.5 text-[0.75rem] text-ink-500 dark:text-ink-400">
                {payment.status} ({payment.settlementIntent || "unknown intent"}) for{" "}
                {Math.round(payment.stuckForMs / 60000)} min · order {payment.orderStatus || "missing"}
              </p>
              <p className="mt-0.5 font-mono text-[11px] text-ink-500 dark:text-ink-400">
                {payment.razorpayPaymentId || "no Razorpay payment id"}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              {payment.status === "releasing" || payment.status === "refunding" ? (
                <>
                  {payment.status === "releasing" && (
                    <button
                      disabled={busy === payment._id}
                      onClick={() => run(payment._id, "reverse")}
                      className="btn-ghost btn-sm text-[var(--warning-fg)]"
                    >
                      Refund instead
                    </button>
                  )}
                  <button
                    disabled={busy === payment._id}
                    onClick={() => run(payment._id)}
                    className="btn-secondary btn-sm"
                  >
                    {busy === payment._id ? "Reconciling…" : "Reconcile"}
                  </button>
                </>
              ) : (
                <span className="badge-warning">Manual review</span>
              )}
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Admin order desk: inspect escrow state and settle an order manually. */
export default function OrdersPage() {
  const [status, setStatus] = useState<
    | "pending_payment"
    | "active"
    | "in_progress"
    | "submitted"
    | "delivered"
    | "revision_requested"
    | "completed"
    | "cancelled"
    | "disputed"
    | "late"
    | ""
  >("");
  const orders = useQuery(api.adminOps.getAdminOrders, {
    status: status || undefined,
  });
  const resolve = useMutation(api.adminOps.adminResolveOrder);
  const [busy, setBusy] = useState<string | null>(null);

  const settle = async (orderId: any, action: "refund" | "release") => {
    setBusy(orderId);
    try {
      await resolve({ orderId, action, notes: `Settled from admin order desk (${action}).` });
      toast.success(action === "refund" ? "Refund initiated." : "Release initiated.");
    } catch (err: any) {
      toast.error(err.message || "Could not settle the order.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div>
      <StuckSettlements />
    <div className="card p-5 sm:p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <h3 className="section-title">Orders &amp; escrow</h3>
        <select
          value={status}
          onChange={(e) => setStatus(e.target.value as any)}
          className="input-field sm:max-w-[200px] !py-2 !text-sm"
        >
          <option value="">All statuses</option>
          <option value="pending_payment">Pending payment</option>
          <option value="active">Active</option>
          <option value="in_progress">In progress</option>
          <option value="submitted">Submitted</option>
          <option value="delivered">Delivered</option>
          <option value="revision_requested">Revision requested</option>
          <option value="completed">Completed</option>
          <option value="cancelled">Cancelled</option>
          <option value="disputed">Disputed</option>
          <option value="late">Late</option>
        </select>
      </div>

      {orders === undefined ? (
        <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">Loading orders…</p>
      ) : orders.length === 0 ? (
        <p className="text-[0.8125rem] text-ink-500 dark:text-ink-400">No orders for this filter.</p>
      ) : (
        <div className="space-y-3">
          {orders.map((order) => {
            // Only funded escrow can be settled. A finalised order with a
            // funded payment is a failed settlement, so it stays actionable as
            // a retry instead of stranding the money.
            const settleable =
              !order.deletedAt && order.paymentStatus === "funded";
            const canRefund = settleable && order.status !== "completed";
            const canRelease = settleable && order.status !== "cancelled";
            return (
              <div
                key={order._id}
                className="rounded-md border border-ink-200 p-4 dark:border-dark-border"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-[0.875rem] font-semibold text-ink-900 dark:text-ink-50">{order.title}</p>
                    <p className="mt-0.5 text-[0.75rem] text-ink-500 dark:text-ink-400">
                      ₹{order.price.toLocaleString("en-IN")} · fee ₹
                      {(order.platformFee ?? 0).toLocaleString("en-IN")} · payout ₹
                      {(order.freelancerPayout ?? 0).toLocaleString("en-IN")}
                    </p>
                    <p className="mt-1 text-[0.75rem] text-ink-500 dark:text-ink-400">
                      Client: {order.clientEmail || "—"} · Freelancer:{" "}
                      {order.freelancerEmail || "—"}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="badge-neutral">
                      {order.status}
                    </span>
                    <p className="mt-1 text-[0.75rem] text-ink-500 dark:text-ink-400">
                      Escrow: {order.paymentStatus || "no payment"}
                    </p>
                  </div>
                </div>

                {settleable && (canRefund || canRelease) && (
                  <div className="mt-3 flex flex-wrap gap-2 border-t border-ink-200/70 pt-3 dark:border-dark-border/70">
                    {canRefund && (
                      <button
                        disabled={busy === order._id}
                        onClick={() => settle(order._id, "refund")}
                        className="btn-secondary btn-sm text-[var(--warning-fg)]"
                      >
                        {order.status === "cancelled" ? "Retry refund" : "Refund client"}
                      </button>
                    )}
                    {canRelease && (
                      <button
                        disabled={busy === order._id}
                        onClick={() => settle(order._id, "release")}
                        className="btn-secondary btn-sm text-[var(--success-fg)]"
                      >
                        {order.status === "completed" ? "Retry payout" : "Release to freelancer"}
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
    </div>
  );
}
