import { createRoot } from "react-dom/client";
import { ConvexAuthProvider } from "@convex-dev/auth/react";
import { ConvexReactClient } from "convex/react";
import "./index.css";
import App from "./App";
import { HelmetProvider } from 'react-helmet-async';
import * as Sentry from "@sentry/react";
import { ThemeProvider } from "./hooks/useTheme";
import { initAnalyticsIfConsented } from "./lib/analytics";

const sentryDsn = import.meta.env.VITE_SENTRY_DSN as string | undefined;

if (!sentryDsn) {
  console.warn(
    "[CollegeGig] VITE_SENTRY_DSN is not set — production errors will not be reported."
  );
}

Sentry.init({
  dsn: sentryDsn,
  integrations: [
    Sentry.browserTracingIntegration(),
    Sentry.replayIntegration({
      // Never capture form bodies or request payloads: the app handles PAN,
      // bank details and password fields.
      maskAllInputs: true,
      blockAllMedia: true,
    }),
  ],
  tracesSampleRate: 0.1, // 10% of transactions — 100% will exhaust quota at production traffic
  replaysSessionSampleRate: 0.1, // Record 10% of standard user sessions
  replaysOnErrorSampleRate: 1.0, // Record 100% of sessions that end in an error
  sendDefaultPii: false,
  beforeSend(event) {
    // Strip PII before events leave the browser.
    if (event.user) {
      event.user = { id: event.user.id };
    }
    if (event.request) {
      delete event.request.data;
      delete event.request.cookies;
      delete event.request.headers;
    }
    return event;
  },
});

// Product analytics stay off until the visitor accepts; see ConsentBanner.
initAnalyticsIfConsented();

const convexUrl = import.meta.env.VITE_CONVEX_URL as string | undefined;
if (!convexUrl) {
  throw new Error(
    "[CollegeGig] VITE_CONVEX_URL is not set. " +
    "Add it to your .env.local file: VITE_CONVEX_URL=https://your-deployment.convex.cloud"
  );
}

const razorpayKeyId = import.meta.env.VITE_RAZORPAY_KEY_ID as string | undefined;
if (!razorpayKeyId) {
  console.warn(
    "[CollegeGig] VITE_RAZORPAY_KEY_ID is not set. " +
    "Payments will not work until this is configured."
  );
}

const convex = new ConvexReactClient(convexUrl);

createRoot(document.getElementById("root")!).render(
  <ConvexAuthProvider client={convex}>
    <ThemeProvider>
      <HelmetProvider>
        <Sentry.ErrorBoundary fallback={
          <div className="min-h-screen flex flex-col items-center justify-center text-center p-4 bg-white dark:bg-dark-bg">
            <h2 className="text-2xl font-bold text-red-600 mb-2">Oops! Something went wrong.</h2>
            <p className="text-gray-600 dark:text-gray-400">Our engineering team has been notified and is looking into it.</p>
          </div>
        }>
          <App />
        </Sentry.ErrorBoundary>
      </HelmetProvider>
    </ThemeProvider>
  </ConvexAuthProvider>,
);
