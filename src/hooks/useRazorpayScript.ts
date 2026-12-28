import { useEffect, useState } from "react";
import { toast } from "sonner";

/** Shared Razorpay Checkout settings so every payment flow matches. */
export const RAZORPAY_CHECKOUT_NAME = "CollegeGig";
export const RAZORPAY_THEME_COLOR = "#B4441C";

/**
 * Loads Razorpay's Checkout script once per page and reports when
 * `window.Razorpay` is ready. Used by every place that opens Checkout.
 */
export function useRazorpayScript(): boolean {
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
      console.error("[Razorpay] Failed to load checkout script.");
      toast.error("Payment system failed to load. Please refresh and try again.");
    };
    document.body.appendChild(script);
  }, [isLoaded]);

  return isLoaded;
}
