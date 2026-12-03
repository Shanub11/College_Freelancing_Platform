import { useMutation, useAction } from "convex/react";
import { api } from "../../convex/_generated/api";
import { useState, useEffect } from "react";
import { Id } from "../../convex/_generated/dataModel";
import { useNavigate } from "react-router-dom";
import { toast } from "sonner";
import { PaymentMethodBadges } from "./PaymentMethodBadges";
import { analyticsEvents, trackWhenSucceeded } from "../lib/analyticsEvents";

function useRazorpayScript(): boolean {
  const [isLoaded, setIsLoaded] = useState(
    typeof window !== "undefined" && !!window.Razorpay
  );

  useEffect(() => {
    if (isLoaded) return;

    const existingScript = document.querySelector(
      'script[src="https://checkout.razorpay.com/v1/checkout.js"]'
    );

    if (existingScript) {
      existingScript.addEventListener("load", () => setIsLoaded(true));
      return;
    }

    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => setIsLoaded(true);
    script.onerror = () => {
      toast.error("Payment system failed to load. Please refresh and try again.");
    };
    document.body.appendChild(script);
  }, [isLoaded]);

  return isLoaded;
}

export function ProposalActions({
  proposalId,
  amount,
  clientName,
  clientEmail,
  disabledReason,
}: {
  proposalId: Id<"proposals">;
  amount: number;
  clientName?: string;
  clientEmail?: string;
  disabledReason?: string;
}) {
  const navigate = useNavigate();
  const acceptProposal = useMutation(api.proposals.acceptProposal);
  const rejectProposal = useMutation(api.proposals.rejectProposal);
  const createRazorpayOrder = useAction(api.paymentActions.createRazorpayOrder);
  const razorpayReady = useRazorpayScript();

  const [isLoading, setIsLoading] = useState(false);

  const handleAccept = async () => {
    if (disabledReason) {
      toast.error(disabledReason);
      return;
    }

    const razorpayKeyId = import.meta.env.VITE_RAZORPAY_KEY_ID as string;
    if (!razorpayKeyId) {
      toast.error("Payment system is not configured. Please contact support.");
      return;
    }

    if (!razorpayReady || !window.Razorpay) {
      toast.error("Payment system is still loading. Please wait a moment.");
      return;
    }

    setIsLoading(true);
    try {
      const orderId = await trackWhenSucceeded(
        acceptProposal({ proposalId }),
        analyticsEvents.orderCreated("proposal")
      );
      const razorpayOrderId = await createRazorpayOrder({ orderId });

      const options = {
        key: razorpayKeyId,
        amount: amount * 100,
        currency: "INR",
        name: "CollegeGig",
        description: "Escrow Payment for Order",
        order_id: razorpayOrderId,
        handler: function (_response: Record<string, unknown>) {
          toast.success(
            "Payment received! Your order will activate shortly once confirmed.",
            { duration: 6000 }
          );
        },
        prefill: {
          name: clientName,
          email: clientEmail,
        },
        theme: { color: "#2563eb" },
      };

      const rzp = new window.Razorpay(options);
      rzp.on("payment.failed", function () {
        toast.error("Payment failed. Please try again.");
      });
      rzp.open();
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Failed to process.";
      console.error("Accept flow failed:", error);
      toast.error(message);
    } finally {
      setIsLoading(false);
    }
  };

  const handleReject = async () => {
    if (!confirm("Are you sure you want to reject this proposal?")) return;
    try {
      await rejectProposal({ proposalId });
      toast.success("Proposal rejected successfully.");
      navigate(0);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Failed to reject.";
      console.error("Reject failed:", error);
      toast.error(message);
    }
  };

  const isDisabled = isLoading || !razorpayReady || !!disabledReason;

  return (
    <div className="flex flex-col gap-3 w-full max-w-md">
      <div className="flex gap-3">
        <button
          onClick={handleAccept}
          disabled={isDisabled}
          className="btn-primary flex-1"
        >
          {isLoading
            ? "Processing..."
            : disabledReason
            ? "Payout Pending"
            : !razorpayReady
            ? "Loading..."
            : "Accept & Pay"}
        </button>
        <button
          onClick={handleReject}
          disabled={isLoading}
          className="btn-secondary flex-1 text-[var(--danger-fg)]"
        >
          Reject
        </button>
      </div>
      <div className="alert-neutral items-start gap-2 p-3 text-[0.75rem]"
      >
        <span className="text-sm leading-none">🔒</span>
        <p className="font-medium">
          Your money is safe. Payment is held securely in escrow and released 
          only after you approve the work.
        </p>
      </div>
      <PaymentMethodBadges />
    </div>
  );
}
