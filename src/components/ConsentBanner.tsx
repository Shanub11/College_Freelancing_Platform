import { useEffect, useState } from "react";
import { getAnalyticsConsent, isAnalyticsConfigured, setAnalyticsConsent } from "../lib/analytics";

/**
 * A quiet, non-blocking consent notice. Shown only when analytics is actually
 * configured and the visitor has not chosen yet. Nothing is loaded or sent
 * before an explicit accept.
 */
export function ConsentBanner() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (isAnalyticsConfigured() && getAnalyticsConsent() === "unset") {
      setVisible(true);
    }
  }, []);

  if (!visible) return null;

  const choose = (choice: "granted" | "denied") => {
    setAnalyticsConsent(choice);
    setVisible(false);
  };

  return (
    <div className="fixed inset-x-0 bottom-0 z-[60] px-3 pb-3 sm:px-6 sm:pb-6">
      <div
        role="region"
        aria-label="Privacy choices"
        className="mx-auto flex max-w-3xl flex-col gap-3 rounded-lg border border-ink-200 dark:border-dark-border bg-white dark:bg-dark-surface p-4 shadow-card-hover sm:flex-row sm:items-center sm:justify-between"
      >
        <p className="text-[13px] leading-relaxed text-ink-600 dark:text-ink-300">
          We use product analytics to see which parts of CollegeGig are used. It is optional and
          off until you accept. See our{" "}
          <a href="/privacy" className="underline underline-offset-2 text-ink-900 dark:text-white">
            Privacy Policy
          </a>
          .
        </p>
        <div className="flex flex-none items-center gap-2">
          <button onClick={() => choose("denied")} className="btn-secondary !px-3.5 !py-2 !text-[0.8125rem]">
            No thanks
          </button>
          <button onClick={() => choose("granted")} className="btn-primary !px-3.5 !py-2 !text-[0.8125rem]">
            Accept
          </button>
        </div>
      </div>
    </div>
  );
}
