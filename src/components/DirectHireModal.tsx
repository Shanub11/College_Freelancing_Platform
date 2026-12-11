import { useState } from "react";
import { useAction, useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Id } from "../../convex/_generated/dataModel";
import { toast } from "sonner";
import { PaymentMethodBadges } from "./PaymentMethodBadges";
import { analyticsEvents, trackWhenSucceeded } from "../lib/analyticsEvents";

export interface DirectHireGig {
  _id: Id<"gigs">;
  freelancerId: Id<"users">;
  title: string;
  basePrice: number;
  deliveryTime: number;
}

interface DirectHireModalProps {
  gig: DirectHireGig;
  onClose: () => void;
}

export function DirectHireModal({ gig, onClose }: DirectHireModalProps) {
  const createDirectOrder = useMutation(api.projects.createDirectOrder);
  const createRazorpayOrder = useAction(api.paymentActions.createRazorpayOrder);

  const [formData, setFormData] = useState({
    title: `Direct Order: ${gig.title}`,
    description: `I would like to hire you for your service "${gig.title}". Here are my specific requirements:\n\n`,
    price: gig.basePrice,
    deliveryTime: gig.deliveryTime,
  });
  const [isLoading, setIsLoading] = useState(false);
  const [errors, setErrors] = useState<{
    title?: string;
    description?: string;
    price?: string;
    deliveryTime?: string;
  }>({});

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    const nextErrors: typeof errors = {};
    if (!formData.title.trim()) nextErrors.title = "Give this order a title.";
    if (!formData.description.trim())
      nextErrors.description = "Describe what you need from the freelancer.";
    // Matches the backend minimum in projects.createDirectOrder.
    if (!Number.isFinite(formData.price) || formData.price < 50)
      nextErrors.price = "Enter an amount of at least Rs 50.";
    if (!Number.isFinite(formData.deliveryTime) || formData.deliveryTime < 1)
      nextErrors.deliveryTime = "Delivery must be at least 1 day.";
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) return;

    setIsLoading(true);
    try {
      const razorpayKeyId = import.meta.env.VITE_RAZORPAY_KEY_ID as string;
      if (!razorpayKeyId) {
        toast.error("Payment system is not configured. Please contact support.");
        return;
      }

      const orderId = await trackWhenSucceeded(
        createDirectOrder({
          freelancerId: gig.freelancerId,
          gigId: gig._id,
          title: formData.title,
          description: formData.description,
          price: formData.price,
          deliveryTime: formData.deliveryTime,
        }),
        analyticsEvents.orderCreated("direct_hire")
      );

      const razorpayOrderId = await createRazorpayOrder({ orderId });

      if (!window.Razorpay) {
        toast.error("Payment checkout is still loading. Please try again.");
        return;
      }

      const rzp = new window.Razorpay({
        key: razorpayKeyId,
        amount: Math.round(formData.price * 100),
        currency: "INR",
        name: "College Freelancing Platform",
        description: "Escrow Payment for Direct Order",
        order_id: razorpayOrderId,
        handler: async () => {
          toast.success("Payment received! Your order will activate shortly.", {
            duration: 6000,
          });
          onClose();
        },
        theme: { color: "#3399cc" },
      });
      rzp.open();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : "Failed to initiate direct hire";
      toast.error(message);
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="modal-overlay">
      <div className="modal-content max-w-lg p-6">
        <button onClick={onClose} aria-label="Close" className="btn-icon btn-icon-sm absolute right-4 top-4">×</button>
        <h2 className="mb-4 pr-10 text-[1.0625rem] font-semibold text-ink-900 dark:text-ink-50">Hire for: {gig.title}</h2>
        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          <div>
            <label className="field-label mb-1" htmlFor="direct-hire-title">
              Order Title
            </label>
            <input
              id="direct-hire-title"
              required
              type="text"
              value={formData.title}
              aria-invalid={Boolean(errors.title)}
              aria-describedby={errors.title ? "direct-hire-title-error" : undefined}
              onChange={(e) => {
                setFormData((prev) => ({ ...prev, title: e.target.value }));
                if (errors.title) setErrors((prev) => ({ ...prev, title: undefined }));
              }}
              className="input-field"
            />
            {errors.title && (
              <p id="direct-hire-title-error" role="alert" className="hint mt-1 text-[var(--danger-fg)]">
                {errors.title}
              </p>
            )}
          </div>
          <div>
            <label className="field-label mb-1" htmlFor="direct-hire-description">
              Requirements &amp; Instructions
            </label>
            <textarea
              id="direct-hire-description"
              required
              rows={4}
              value={formData.description}
              aria-invalid={Boolean(errors.description)}
              aria-describedby={errors.description ? "direct-hire-description-error" : undefined}
              onChange={(e) => {
                setFormData((prev) => ({ ...prev, description: e.target.value }));
                if (errors.description) setErrors((prev) => ({ ...prev, description: undefined }));
              }}
              className="input-field"
            />
            {errors.description && (
              <p id="direct-hire-description-error" role="alert" className="hint mt-1 text-[var(--danger-fg)]">
                {errors.description}
              </p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="field-label mb-1" htmlFor="direct-hire-price">
                Price (Rs)
              </label>
              <input
                id="direct-hire-price"
                required
                type="number"
                min="50"
                value={formData.price}
                aria-invalid={Boolean(errors.price)}
                aria-describedby={errors.price ? "direct-hire-price-error" : undefined}
                onChange={(e) => {
                  setFormData((prev) => ({ ...prev, price: parseInt(e.target.value) || 0 }));
                  if (errors.price) setErrors((prev) => ({ ...prev, price: undefined }));
                }}
                className="input-field"
              />
              {errors.price && (
                <p id="direct-hire-price-error" role="alert" className="hint mt-1 text-[var(--danger-fg)]">
                  {errors.price}
                </p>
              )}
            </div>
            <div>
              <label className="field-label mb-1" htmlFor="direct-hire-delivery">
                Delivery (Days)
              </label>
              <input
                id="direct-hire-delivery"
                required
                type="number"
                min="1"
                value={formData.deliveryTime}
                aria-invalid={Boolean(errors.deliveryTime)}
                aria-describedby={errors.deliveryTime ? "direct-hire-delivery-error" : undefined}
                onChange={(e) => {
                  setFormData((prev) => ({ ...prev, deliveryTime: parseInt(e.target.value) || 0 }));
                  if (errors.deliveryTime) setErrors((prev) => ({ ...prev, deliveryTime: undefined }));
                }}
                className="input-field"
              />
              {errors.deliveryTime && (
                <p id="direct-hire-delivery-error" role="alert" className="hint mt-1 text-[var(--danger-fg)]">
                  {errors.deliveryTime}
                </p>
              )}
            </div>
          </div>
          <div className="alert-neutral gap-3 p-4 text-[0.8125rem]">
            <span className="text-base leading-none" aria-hidden="true">🔒</span>
            <div>
              <p className="mb-1 font-semibold">Secure escrow payment</p>
              <p className="opacity-90">Your Rs {formData.price} payment will be held securely in escrow and released to the freelancer only after you approve the delivered work.</p>
            </div>
          </div>
          <button type="submit" disabled={isLoading} className="btn-primary w-full">
            {isLoading ? "Processing..." : `Pay Rs ${formData.price.toLocaleString("en-IN")} & Start Order`}
          </button>
          <PaymentMethodBadges />
        </form>
      </div>
    </div>
  );
}
