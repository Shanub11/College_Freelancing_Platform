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
      <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-500 dark:text-ink-400">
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
        <div className="flex items-center gap-1.5 rounded border border-ink-200 bg-ink-50 px-2 py-1 dark:border-dark-border dark:bg-dark-surface-2">
          <CreditCard className="h-3 w-3 text-ink-500 dark:text-ink-400" />
          <span className="text-[0.6875rem] font-medium text-ink-600 dark:text-ink-300">Cards</span>
        </div>
        {/* Net Banking */}
        <div className="flex items-center gap-1.5 rounded border border-ink-200 bg-ink-50 px-2 py-1 dark:border-dark-border dark:bg-dark-surface-2">
          <Landmark className="h-3 w-3 text-ink-500 dark:text-ink-400" />
          <span className="text-[0.6875rem] font-medium text-ink-600 dark:text-ink-300">NetBanking</span>
        </div>
      </div>
      {/* Trust indicator */}
      <p className="flex items-center gap-1 text-[0.625rem] text-ink-500 dark:text-ink-400">
        <Lock className="h-3 w-3" />
        <span>Secured by Razorpay · 256-bit SSL encryption</span>
      </p>
    </div>
  );
}