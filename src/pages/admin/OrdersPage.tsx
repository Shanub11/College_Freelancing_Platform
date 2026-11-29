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
    <div className="bg-white dark:bg-dark-surface shadow-sm rounded-lg p-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <h3 className="text-lg font-medium text-gray-900 dark:text-white">Orders &amp; escrow</h3>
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
        <p className="text-gray-500 dark:text-gray-400 text-sm">Loading orders…</p>
      ) : orders.length === 0 ? (
        <p className="text-gray-500 dark:text-gray-400 text-sm">No orders for this filter.</p>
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
                className="border border-gray-200 dark:border-dark-border rounded-lg p-4"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="font-semibold text-gray-900 dark:text-white">{order.title}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                      ₹{order.price.toLocaleString("en-IN")} · fee ₹
                      {(order.platformFee ?? 0).toLocaleString("en-IN")} · payout ₹
                      {(order.freelancerPayout ?? 0).toLocaleString("en-IN")}
                    </p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      Client: {order.clientEmail || "—"} · Freelancer:{" "}
                      {order.freelancerEmail || "—"}
                    </p>
                  </div>
                  <div className="text-right">
                    <span className="inline-block text-xs font-semibold px-2.5 py-1 rounded-full bg-gray-100 dark:bg-dark-surface-2 text-gray-700 dark:text-gray-300">
                      {order.status}
                    </span>
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                      Escrow: {order.paymentStatus || "no payment"}
                    </p>
                  </div>
                </div>

                {settleable && (
                  <div className="flex flex-wrap gap-2 mt-3 pt-3 border-t border-gray-100 dark:border-dark-border">
                    <button
                      disabled={busy === order._id}
                      onClick={() => settle(order._id, "refund")}
                      className="text-xs font-medium px-3 py-1.5 rounded-lg bg-yellow-50 text-yellow-800 hover:bg-yellow-100 disabled:opacity-50"
                    >
                      Refund client
                    </button>
                    <button
                      disabled={busy === order._id}
                      onClick={() => settle(order._id, "release")}
                      className="text-xs font-medium px-3 py-1.5 rounded-lg bg-green-50 text-green-700 hover:bg-green-100 disabled:opacity-50"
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
