import { useId, useState } from "react";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { toast } from "sonner";
import { analyticsEvents, trackWhenSucceeded } from "../lib/analyticsEvents";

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
  const declineOrder = useMutation(api.projects.declineOrder);

  const [modal, setModal] = useState<ModalKind>(null);
  const [reason, setReason] = useState("");
  const [days, setDays] = useState(3);
  const [amount, setAmount] = useState<number | "">("");
  const [busy, setBusy] = useState(false);

  // This component renders once per order card, so the field ids are namespaced
  // per instance: two dialogs that are somehow open at the same time must not
  // share ids, or every htmlFor / aria-describedby would resolve to the wrong node.
  const uid = useId();
  const extendDaysId = `${uid}-extend-days`;
  const extendDaysHintId = `${uid}-extend-days-hint`;
  const extendDaysErrorId = `${uid}-extend-days-error`;
  const reasonId = `${uid}-reason`;
  const reasonHintId = `${uid}-reason-hint`;
  const reasonErrorId = `${uid}-reason-error`;

  const status = order.status as string;
  const isFinal = status === "completed" || status === "cancelled" || status === "disputed";
  const canReviewDelivery = role === "client" && (status === "submitted" || status === "delivered");
  const canExtend = role === "client" && (status === "active" || status === "revision_requested");
  const canDecline =
    role === "freelancer" && (status === "active" || status === "in_progress");
  const graceEnd = (order.deadline || 0) + 24 * 60 * 60 * 1000;
  // Late cancellation is only accepted on live work; a submitted order must be
  // approved or revised instead.
  const canCancelLate =
    role === "client" &&
    (status === "active" || status === "revision_requested") &&
    order.deadline &&
    Date.now() >= graceEnd;
  // An unpaid order has no escrow to dispute.
  const canDispute = [
    "active",
    "in_progress",
    "submitted",
    "delivered",
    "revision_requested",
  ].includes(status);
  const daysInvalid = !Number.isInteger(days) || days < 1 || days > 30;
  const reasonInvalid = reason.trim().length > 0 && reason.trim().length < 10;

  const close = () => {
    setModal(null);
    setReason("");
    setDays(3);
    setAmount("");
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
                  () =>
                    trackWhenSucceeded(
                      completeOrder({ orderId: order._id }),
                      analyticsEvents.fundsReleased("order_card")
                    ),
                  "Work approved — funds are being released to the freelancer."
                );
              }
            }}
            className="btn-primary btn-sm"
          >
            Approve &amp; release
          </button>
        )}

        {canReviewDelivery && (
          <button
            onClick={() => setModal("revision")}
            className="btn-secondary btn-sm"
          >
            Request revision
          </button>
        )}

        {canExtend && (
          <button
            onClick={() => setModal("extend")}
            className="btn-secondary btn-sm"
          >
            Extend deadline
          </button>
        )}

        {canDecline && (
          <button
            onClick={() => {
              if (
                confirm(
                  "Decline this order? The order will be cancelled and the client will be refunded."
                )
              ) {
                run(
                  () => declineOrder({ orderId: order._id }),
                  "Order declined and the client has been refunded."
                );
              }
            }}
            className="btn-danger-quiet btn-sm"
          >
            Decline order
          </button>
        )}

        {canCancelLate && (
          <button
            onClick={() =>
              run(() => cancelLateOrder({ orderId: order._id }), "Order cancelled and refunded.")
            }
            className="btn-danger-quiet btn-sm"
          >
            Cancel late order
          </button>
        )}

        {canDispute && (
          <button
            onClick={() => {
              setAmount(Number(order.price) || "");
              setModal("dispute");
            }}
            className="btn-ghost btn-sm text-ink-500 hover:text-[var(--danger-fg)] dark:text-ink-400"
          >
            Open dispute
          </button>
        )}
      </div>

      {modal && (
        <div className="modal-overlay" onClick={close}>
          <div
            className="modal-content w-full max-w-md"
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
          >
            <div className="modal-body">
            <h3 className="font-display text-[1.5rem] leading-tight text-ink-900 dark:text-ink-50">
              {modal === "dispute" && "Open a dispute"}
              {modal === "revision" && "Request a revision"}
              {modal === "extend" && "Extend the deadline"}
            </h3>
            <p className="text-xs text-ink-500 dark:text-ink-400 mt-1 font-mono truncate">
              {order.title}
            </p>

            {modal === "extend" ? (
              <>
                <label
                  htmlFor={extendDaysId}
                  className="block text-sm font-medium text-ink-700 dark:text-ink-200 mt-5 mb-1.5"
                >
                  Extra days (1–30)
                </label>
                <input
                  id={extendDaysId}
                  type="number"
                  min={1}
                  max={30}
                  value={days}
                  aria-invalid={daysInvalid}
                  aria-describedby={
                    daysInvalid ? `${extendDaysHintId} ${extendDaysErrorId}` : extendDaysHintId
                  }
                  onChange={(e) => setDays(Number(e.target.value))}
                  className="input-field"
                />
                <p id={extendDaysHintId} className="hint mt-1">
                  Extensions run from 1 to 30 days.
                </p>
                {daysInvalid && (
                  <p
                    id={extendDaysErrorId}
                    role="alert"
                    className="hint mt-1 text-[var(--danger-fg)]"
                  >
                    Enter a whole number of days between 1 and 30.
                  </p>
                )}
              </>
            ) : (
              <>
                <label
                  htmlFor={reasonId}
                  className="block text-sm font-medium text-ink-700 dark:text-ink-200 mt-5 mb-1.5"
                >
                  {modal === "dispute" ? "What went wrong?" : "What needs to change?"}
                </label>
                <textarea
                  id={reasonId}
                  rows={4}
                  value={reason}
                  aria-invalid={reasonInvalid}
                  aria-describedby={
                    reasonInvalid ? `${reasonHintId} ${reasonErrorId}` : reasonHintId
                  }
                  onChange={(e) => setReason(e.target.value)}
                  className="input-field resize-y"
                  placeholder={
                    modal === "dispute"
                      ? "Describe the problem in at least 10 characters. Support will review both sides."
                      : "Describe the changes you need from the freelancer."
                  }
                />
                <p id={reasonHintId} className="hint mt-1">
                  At least 10 characters.
                </p>
                {modal === "dispute" && (
                  <>
                    <label
                      htmlFor={`${reasonId}-amount`}
                      className="block text-sm font-medium text-ink-700 dark:text-ink-200 mt-4 mb-1.5"
                    >
                      Disputed amount (₹)
                    </label>
                    <input
                      id={`${reasonId}-amount`}
                      type="number"
                      min={1}
                      max={Number(order.price) || undefined}
                      value={amount}
                      onChange={(e) => setAmount(e.target.value === "" ? "" : Number(e.target.value))}
                      className="input-field"
                    />
                    <p className="hint mt-1">
                      Between ₹1 and the order price (₹{order.price}).
                    </p>
                  </>
                )}
                {reasonInvalid && (
                  <p
                    id={reasonErrorId}
                    role="alert"
                    className="hint mt-1 text-[var(--danger-fg)]"
                  >
                    Use at least 10 characters — currently {reason.trim().length}.
                  </p>
                )}
              </>
            )}

            <div className="modal-footer">
              <button onClick={close} className="btn-ghost">
                Cancel
              </button>
              <button
                disabled={
                  busy ||
                  (modal === "extend"
                    ? daysInvalid
                    : reason.trim().length < 10 ||
                      (modal === "dispute" &&
                        (amount === "" ||
                          !Number.isFinite(Number(amount)) ||
                          Number(amount) <= 0 ||
                          Number(amount) > Number(order.price))))
                }
                onClick={() => {
                  if (modal === "dispute") {
                    run(
                      () =>
                        openDispute({
                          orderId: order._id,
                          reason: reason.trim(),
                          amount: Number(amount),
                        }),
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
        </div>
      )}
    </>
  );
}

export default OrderActionButtons;
