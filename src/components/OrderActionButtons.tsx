import { useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { toast } from "sonner";

type ModalKind = "dispute" | "revision" | "extend" | null;

/**
 * Order actions that until now existed only in the backend:
 * open a dispute, request a revision, extend the deadline and cancel a late order.
 */
export function OrderActionButtons({
  order,
  role,
}: {
  order: any;
  role: "client" | "freelancer";
}) {
  const openDispute = useMutation(api.disputes.openDispute);
  const completeOrder = useMutation(api.projects.completeOrderAndReleaseFunds);
  const requestRevision = useMutation(api.projects.requestRevision);
  const extendDeadline = useMutation(api.projects.extendDeadline);
  const cancelLateOrder = useMutation(api.projects.cancelLateOrder);

  const [modal, setModal] = useState<ModalKind>(null);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState(3);
  const [busy, setBusy] = useState(false);

  const status = order.status as string;
  const isFinal = status === "completed" || status === "cancelled" || status === "disputed";
  const canReviewDelivery = role === "client" && (status === "submitted" || status === "delivered");
  const canExtend = role === "client" && (status === "active" || status === "revision_requested");
  const graceEnd = (order.deadline || 0) + 24 * 60 * 60 * 1000;
  const canCancelLate =
    role === "client" && !isFinal && order.deadline && Date.now() >= graceEnd;

  const close = () => {
    setModal(null);
    setReason("");
    setDays(3);
  };

  const run = async (fn: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      await fn();
      toast.success(success);
      close();
    } catch (err: any) {
      toast.error(err.message || "That action could not be completed.");
    } finally {
      setBusy(false);
    }
  };

  // Nothing to act on (completed, cancelled or disputed): render nothing so the
  // order card does not carry an empty action row.
  if (isFinal) return null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {canReviewDelivery && (
          <button
            onClick={() => {
              if (
                confirm(
                  "Approve this delivery and release the escrowed funds to the freelancer? This cannot be undone."
                )
              ) {
                run(
                  () => completeOrder({ orderId: order._id }),
                  "Work approved — funds are being released to the freelancer."
                );
              }
            }}
            className="btn-primary !px-3 !py-1.5 !text-[0.8125rem]"
          >
            Approve &amp; release
          </button>
        )}

        {canReviewDelivery && (
          <button
            onClick={() => setModal("revision")}
            className="btn-secondary !px-3 !py-1.5 !text-[0.8125rem]"
          >
            Request revision
          </button>
        )}

        {canExtend && (
          <button
            onClick={() => setModal("extend")}
            className="btn-secondary !px-3 !py-1.5 !text-[0.8125rem]"
          >
            Extend deadline
          </button>
        )}

        {canCancelLate && (
          <button
            onClick={() =>
              run(() => cancelLateOrder({ orderId: order._id }), "Order cancelled and refunded.")
            }
            className="inline-flex items-center px-3 py-1.5 rounded text-[0.8125rem] font-medium border border-danger-500/40 text-danger-600 hover:bg-danger-50 dark:hover:bg-dark-surface-2 transition-colors"
          >
            Cancel late order
          </button>
        )}

        <button
          onClick={() => setModal("dispute")}
          className="inline-flex items-center px-2.5 py-1.5 rounded text-[0.8125rem] font-medium text-ink-600 dark:text-ink-300 hover:text-danger-600 dark:hover:text-danger-400 hover:bg-ink-50 dark:hover:bg-dark-surface-2 transition-colors"
        >
          Open dispute
        </button>
      </div>

      {modal && (
        <div className="modal-overlay" onClick={close}>
          <div
            className="modal-content w-full max-w-md p-6"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <h3 className="font-display text-[1.5rem] leading-tight text-ink-900 dark:text-white">
              {modal === "dispute" && "Open a dispute"}
              {modal === "revision" && "Request a revision"}
              {modal === "extend" && "Extend the deadline"}
            </h3>
            <p className="text-xs text-ink-500 dark:text-ink-400 mt-1 font-mono truncate">
              {order.title}
            </p>

            {modal === "extend" ? (
              <>
                <label className="block text-sm font-medium text-ink-700 dark:text-ink-200 mt-5 mb-1.5">
                  Extra days (1–30)
                </label>
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={days}
                  onChange={(e) => setDays(Number(e.target.value))}
                  className="input-field"
                />
              </>
            ) : (
              <>
                <label className="block text-sm font-medium text-ink-700 dark:text-ink-200 mt-5 mb-1.5">
                  {modal === "dispute" ? "What went wrong?" : "What needs to change?"}
                </label>
                <textarea
                  rows={4}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="input-field resize-y"
                  placeholder={
                    modal === "dispute"
                      ? "Describe the problem in at least 10 characters. Support will review both sides."
                      : "Describe the changes you need from the freelancer."
                  }
                />
              </>
            )}

            <div className="flex justify-end gap-2 mt-6">
              <button onClick={close} className="btn-ghost !px-3.5">
                Cancel
              </button>
              <button
                disabled={
                  busy || (modal === "extend" ? days < 1 || days > 30 : reason.trim().length < 10)
                }
                onClick={() => {
                  if (modal === "dispute") {
                    run(
                      () => openDispute({ orderId: order._id, reason: reason.trim() }),
                      "Dispute opened. Support will review it."
                    );
                  } else if (modal === "revision") {
                    run(
                      () => requestRevision({ orderId: order._id, notes: reason.trim() }),
                      "Revision requested."
                    );
                  } else {
                    run(
                      () => extendDeadline({ orderId: order._id, days }),
                      `Deadline extended by ${days} day(s).`
                    );
                  }
                }}
                className="btn-primary"
              >
                {busy ? "Working…" : "Confirm"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export default OrderActionButtons;
