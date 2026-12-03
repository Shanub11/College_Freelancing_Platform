import { useState } from "react";
import { useQuery, useMutation } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { toast } from "sonner";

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
            const settleable =
              !order.deletedAt &&
              (order.paymentStatus === "funded" || order.paymentStatus === "pending") &&
              order.status !== "completed" &&
              order.status !== "cancelled";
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

                {settleable && (
                  <div className="mt-3 flex flex-wrap gap-2 border-t border-ink-200/70 pt-3 dark:border-dark-border/70">
                    <button
                      disabled={busy === order._id}
                      onClick={() => settle(order._id, "refund")}
                      className="btn-secondary btn-sm text-[var(--warning-fg)]"
                    >
                      Refund client
                    </button>
                    <button
                      disabled={busy === order._id}
                      onClick={() => settle(order._id, "release")}
                      className="btn-secondary btn-sm text-[var(--success-fg)]"
                    >
                      Release to freelancer
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
