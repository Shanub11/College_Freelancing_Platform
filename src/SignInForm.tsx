"use client";
import { useAuthActions } from "@convex-dev/auth/react";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useQuery } from "convex/react";
import { toast } from "sonner";
import { AlertCircle, Eye, EyeOff } from "lucide-react";
import { api } from "../convex/_generated/api";
import { analyticsEvents, trackWhenSucceeded } from "./lib/analyticsEvents";

function GoogleMark() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}

export function SignInForm() {
  const { signIn } = useAuthActions();
  // The backend reports which methods it can actually complete, so a
  // deployment without real Google credentials never shows a button that
  // dead-ends on Google's error page. `undefined` means still loading.
  const authProviders = useQuery(api.authProviders.getAuthProviders);
  const googleAvailable = authProviders?.google === true;
  const [searchParams] = useSearchParams();
  const passwordWasReset = searchParams.get("reset") === "success";
  const [flow, setFlow] = useState<"signIn" | "signUp">("signIn");
  const [submitting, setSubmitting] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<{
    email?: string;
    password?: string;
    confirmPassword?: string;
  }>({});
  const [formError, setFormError] = useState("");

  const clearFieldError = (field: keyof typeof fieldErrors) => {
    setFieldErrors((prev) => (prev[field] ? { ...prev, [field]: undefined } : prev));
    setFormError((prev) => (prev ? "" : prev));
  };

  const handleGoogleSignIn = async () => {
    setGoogleLoading(true);
    try {
      await signIn("google", { redirectTo: "/" });
    } catch {
      toast.error("Google sign-in failed. Please try again.");
      setGoogleLoading(false);
    }
  };

  return (
    <div className="w-full">
      {passwordWasReset && (
        <div className="alert-success mb-4" role="status">
          Your password has been updated. Sign in with your new password.
        </div>
      )}

      {googleAvailable && (
        <>
          <button
            type="button"
            id="auth-google-signin"
            onClick={handleGoogleSignIn}
            disabled={googleLoading || submitting}
            className="w-full flex items-center justify-center gap-2.5 px-4 py-2.5 rounded border border-ink-300 dark:border-dark-border bg-white dark:bg-dark-surface text-ink-900 dark:text-white text-sm font-medium hover:bg-ink-50 dark:hover:bg-dark-surface-2 transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
          >
            {googleLoading ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-ink-300 border-t-ink-900" />
            ) : (
              <GoogleMark />
            )}
            {googleLoading ? "Redirecting…" : "Continue with Google"}
          </button>

          <div className="flex items-center gap-3 my-4">
            <div className="flex-1 h-px bg-ink-200 dark:bg-dark-border" />
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-ink-500 dark:text-ink-400">or</span>
            <div className="flex-1 h-px bg-ink-200 dark:bg-dark-border" />
          </div>
        </>
      )}

      {authProviders?.google === false && (
        <p className="mb-4 text-xs text-ink-500 dark:text-ink-400">
          Google sign-in is unavailable right now. Use the email and password you
          signed up with, or reset your password below.
        </p>
      )}

      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          const form = e.target as HTMLFormElement;
          const formData = new FormData(form);

          setFieldErrors({});
          setFormError("");

          if (flow === "signUp" && formData.get("password") !== formData.get("confirmPassword")) {
            setFieldErrors({ confirmPassword: "Passwords do not match." });
            return;
          }

          setSubmitting(true);
          formData.set("flow", flow);
          const isSignUp = flow === "signUp";
          const attempt = signIn("password", formData);
          // Emits only after the credentials were accepted; tracking is a no-op
          // until the visitor has consented to analytics.
          void (isSignUp
            ? trackWhenSucceeded(attempt, analyticsEvents.signedUp())
            : attempt
          ).catch((error) => {
            const message = String(error?.message ?? "");
            if (message.includes("Invalid password")) {
              setFieldErrors({ password: "Incorrect password. Try again, or reset it below." });
            } else if (message.includes("already exists")) {
              setFieldErrors({
                email: "An account with this email already exists. Sign in instead.",
              });
            } else if (message.includes("Could not verify")) {
              setFormError("That email and password did not match an account.");
            } else {
              setFormError(
                flow === "signIn"
                  ? "Could not sign in. Check your details or create an account."
                  : "Could not create the account. Check your details and try again."
              );
            }
            setSubmitting(false);
          });
        }}
      >
        <div>
          <label className="sr-only" htmlFor="auth-email">Email address</label>
          <input
            className="auth-input-field"
            type="email"
            name="email"
            placeholder="you@college.edu"
            autoComplete="email"
            required
            id="auth-email"
            aria-invalid={Boolean(fieldErrors.email)}
            aria-describedby={fieldErrors.email ? "auth-email-error" : undefined}
            onChange={() => clearFieldError("email")}
          />
          {fieldErrors.email && (
            <p id="auth-email-error" role="alert" className="mt-1 text-xs text-[var(--danger-fg)]">
              {fieldErrors.email}
            </p>
          )}
        </div>

        <div>
          <div className="relative">
            <label className="sr-only" htmlFor="auth-password">Password</label>
            <input
              className="auth-input-field !pr-11"
              type={showPassword ? "text" : "password"}
              name="password"
              placeholder="Password"
              autoComplete={flow === "signIn" ? "current-password" : "new-password"}
              required
              id="auth-password"
              aria-invalid={Boolean(fieldErrors.password)}
              aria-describedby={fieldErrors.password ? "auth-password-error" : undefined}
              onChange={() => clearFieldError("password")}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-ink-500 hover:text-ink-700 dark:text-ink-400 dark:hover:text-white transition-colors"
              aria-label={showPassword ? "Hide password" : "Show password"}
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {fieldErrors.password && (
            <p id="auth-password-error" role="alert" className="mt-1 text-xs text-[var(--danger-fg)]">
              {fieldErrors.password}
            </p>
          )}
        </div>

        {flow === "signUp" && (
          <div>
            <label className="sr-only" htmlFor="auth-confirm-password">Confirm password</label>
            <input
              className="auth-input-field"
              type={showPassword ? "text" : "password"}
              name="confirmPassword"
              placeholder="Confirm password"
              autoComplete="new-password"
              required
              id="auth-confirm-password"
              aria-invalid={Boolean(fieldErrors.confirmPassword)}
              aria-describedby={
                fieldErrors.confirmPassword ? "auth-confirm-password-error" : undefined
              }
              onChange={() => clearFieldError("confirmPassword")}
            />
            {fieldErrors.confirmPassword && (
              <p
                id="auth-confirm-password-error"
                role="alert"
                className="mt-1 text-xs text-[var(--danger-fg)]"
              >
                {fieldErrors.confirmPassword}
              </p>
            )}
          </div>
        )}

        {formError && (
          <div className="alert-danger" role="alert">
            <AlertCircle className="h-4 w-4 flex-shrink-0" />
            {formError}
          </div>
        )}

        <button className="auth-button mt-1" type="submit" disabled={submitting || googleLoading} id="auth-submit">
          {submitting ? (
            <span className="flex items-center gap-2">
              <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-white/40 border-t-white" />
              Working…
            </span>
          ) : flow === "signIn" ? (
            "Sign in"
          ) : (
            "Create account"
          )}
        </button>

        {flow === "signIn" && (
          <div className="text-right -mt-1">
            <a
              href="/forgot-password"
              className="text-xs text-ink-500 hover:text-ink-900 dark:text-ink-300 dark:hover:text-white underline underline-offset-2"
            >
              Forgot your password?
            </a>
          </div>
        )}

        <p className="text-center text-xs text-ink-500 dark:text-ink-400 mt-1">
          {flow === "signIn" ? "New to CollegeGig? " : "Already have an account? "}
          <button
            type="button"
            className="text-ink-900 dark:text-white font-medium underline underline-offset-2"
            onClick={() => {
              setFlow(flow === "signIn" ? "signUp" : "signIn");
              setFieldErrors({});
              setFormError("");
            }}
            id="auth-toggle-flow"
          >
            {flow === "signIn" ? "Create an account" : "Sign in"}
          </button>
        </p>
      </form>

      <p className="mt-4 text-center text-[11px] leading-relaxed text-ink-500 dark:text-ink-400">
        By continuing you agree to our{" "}
        <a href="/terms" className="underline underline-offset-2 hover:text-ink-700 dark:hover:text-ink-200">Terms</a>{" "}
        and{" "}
        <a href="/privacy" className="underline underline-offset-2 hover:text-ink-700 dark:hover:text-ink-200">Privacy Policy</a>.
      </p>
    </div>
  );
}
