import posthog from "posthog-js";

/**
 * Analytics consent gate.
 *
 * Product analytics are optional, so nothing is sent to PostHog until the
 * visitor explicitly accepts. The choice is stored locally; declining is a
 * first-class option and is remembered. Error reporting (Sentry, without
 * session replay of form fields) stays on because it is needed to operate the
 * service securely.
 */
const STORAGE_KEY = "cg_analytics_consent";

export type AnalyticsConsent = "granted" | "denied" | "unset";

export function getAnalyticsConsent(): AnalyticsConsent {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    if (value === "granted" || value === "denied") return value;
  } catch {
    // localStorage can be unavailable (private mode, blocked storage).
  }
  return "unset";
}

export function isAnalyticsConfigured(): boolean {
  return Boolean(import.meta.env.VITE_POSTHOG_KEY);
}

let started = false;
let initialized = false;

function start(): void {
  if (!isAnalyticsConfigured()) return;
  if (!initialized) {
    posthog.init(import.meta.env.VITE_POSTHOG_KEY as string, {
      api_host: "https://us.i.posthog.com",
      // Never capture form bodies: the app handles PAN, bank details, passwords.
      mask_all_text: false,
      mask_all_element_attributes: false,
      disable_session_recording: true,
    });
    initialized = true;
  }
  // A previous "decline" leaves an opt-out in PostHog's own storage, which
  // survives reloads. Consent is ours, not PostHog's, so re-assert it on every
  // grant; otherwise a visitor who declined once and later accepted would keep
  // sending nothing while `started` claimed otherwise.
  posthog.opt_in_capturing();
  started = true;
}

export function initAnalyticsIfConsented(): void {
  if (getAnalyticsConsent() === "granted") start();
}

export function setAnalyticsConsent(choice: "granted" | "denied"): void {
  try {
    localStorage.setItem(STORAGE_KEY, choice);
  } catch {
    // Ignore storage failures; the session simply stays untracked.
  }
  if (choice === "granted") {
    start();
  } else if (initialized) {
    posthog.opt_out_capturing();
    started = false;
  }
}

export function track(event: string, properties?: Record<string, unknown>): void {
  if (started) posthog.capture(event, properties);
}

export function identifyUser(userId: string, properties?: Record<string, unknown>): void {
  if (started) posthog.identify(userId, properties);
}

export function resetAnalytics(): void {
  if (started) posthog.reset();
}
