import { AlertTriangle, CheckCircle2, XCircle } from "lucide-react";

export type OrderDispute = {
  status?: string;
  amount?: number | null;
  resolvedAt?: number | null;
} | null;

/**
 * The dispute state of one order, as both parties see it.
 *
 * `getMyClientOrders` / `getMyFreelancerOrders` attach the latest `disputes`
 * row to the order, so the person who opened the ticket can tell whether
 * support is still reviewing it and how it ended. The order's own status only
 * says "disputed"; the resolution lives on the dispute.
 */
export function DisputeNotice({ dispute }: { dispute: OrderDispute }) {
  if (!dispute) return null;

  const amount =
    typeof dispute.amount === "number" && dispute.amount > 0
      ? ` (₹${dispute.amount})`
      : "";

  switch (dispute.status) {
    case "open":
      return (
        <div className="alert-warning mb-4" role="status">
          <AlertTriangle className="h-4 w-4 flex-shrink-0" />
          Support is reviewing this order{amount}. Escrow stays held until they
          decide, so keep any evidence in the order chat.
        </div>
      );
    case "resolved_refund":
      return (
        <div className="alert-success mb-4" role="status">
          <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
          Support closed the dispute{amount}: the payment was refunded to the
          client.
        </div>
      );
    case "resolved_release":
      return (
        <div className="alert-success mb-4" role="status">
          <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
          Support closed the dispute{amount}: the escrowed funds were released to
          the freelancer.
        </div>
      );
    case "resolved_partial":
      return (
        <div className="alert-success mb-4" role="status">
          <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
          Support closed the dispute{amount}: that part was refunded to the client
          and the rest of the escrow was released to the freelancer.
        </div>
      );
    case "resolved_general":
      return (
        <div className="alert-success mb-4" role="status">
          <CheckCircle2 className="h-4 w-4 flex-shrink-0" />
          Support closed the dispute{amount} without moving escrow.
        </div>
      );
    default:
      return (
        <div className="alert-warning mb-4" role="status">
          <XCircle className="h-4 w-4 flex-shrink-0" />
          Dispute status: {dispute.status ?? "unknown"}.
        </div>
      );
  }
}

export default DisputeNotice;
