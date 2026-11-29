import { CreditCard, Landmark, Lock } from "lucide-react";

/**
 * PaymentMethodBadges - Shows accepted payment methods below pay buttons.
 * 
 * Indian users strongly prefer seeing UPI logos before clicking pay.
 * This component is used on all payment CTAs across the app.
 */
export function PaymentMethodBadges() {
  return (
    <div className="flex flex-col items-center gap-2 mt-2">
      <p className="text-xs text-gray-500 dark:text-gray-400 font-medium tracking-wide uppercase">
        Accepted payment methods
      </p>
      <div className="flex items-center justify-center gap-2 flex-wrap">
        {/* UPI */}
        <div className="flex items-center gap-1 bg-ink-100 dark:bg-dark-surface-2 border border-ink-200 dark:border-dark-border px-2 py-1 rounded-md">
          <span className="text-ink-700 dark:text-ink-200 font-bold text-xs">UPI</span>
        </div>
        {/* Google Pay */}
        <div className="flex items-center gap-1 bg-ink-100 dark:bg-dark-surface-2 border border-ink-200 dark:border-dark-border px-2 py-1 rounded-md">
          <span className="text-ink-700 dark:text-ink-200 font-bold text-[11px]">G</span>
          <span className="text-red-600 dark:text-red-400 font-bold text-[11px]">Pay</span>
        </div>
        {/* PhonePe */}
        <div className="flex items-center gap-1 bg-ink-100 dark:bg-dark-surface-2 border border-ink-200 dark:border-dark-border px-2 py-1 rounded-md">
          <span className="text-ink-700 dark:text-ink-200 font-bold text-xs">PhonePe</span>
        </div>
        {/* Paytm */}
        <div className="flex items-center gap-1 bg-ink-100 dark:bg-dark-surface-2 border border-ink-200 dark:border-dark-border px-2 py-1 rounded-md">
          <span className="text-ink-700 dark:text-ink-200 font-bold text-xs">Paytm</span>
        </div>
        {/* Cards */}
        <div className="flex items-center gap-1.5 bg-gray-50 dark:bg-dark-surface-2 border border-gray-200 dark:border-dark-border px-2 py-1 rounded-md">
          <CreditCard className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400" />
          <span className="text-gray-600 dark:text-gray-300 text-xs">Cards</span>
        </div>
        {/* Net Banking */}
        <div className="flex items-center gap-1.5 bg-gray-50 dark:bg-dark-surface-2 border border-gray-200 dark:border-dark-border px-2 py-1 rounded-md">
          <Landmark className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400" />
          <span className="text-gray-600 dark:text-gray-300 text-xs">NetBanking</span>
        </div>
      </div>
      {/* Trust indicator */}
      <p className="text-[10px] text-gray-500 dark:text-gray-400 flex items-center gap-1">
        <Lock className="w-3 h-3" />
        <span>Secured by Razorpay · 256-bit SSL encryption</span>
      </p>
    </div>
  );
}