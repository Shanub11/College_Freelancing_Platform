import { useState } from "react";
import { Link } from "react-router-dom";
import { useAction } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Helmet } from "react-helmet-async";

/**
 * Step 1 of the password reset flow.
 *
 * Submits the address to `password.requestPasswordReset`, which creates a
 * single-use hashed token and emails a link to `/reset-password?token=...`.
 * The screen is identical for known and unknown addresses so it cannot be used
 * to discover which emails have accounts.
 */
export function ForgotPassword() {
  const requestPasswordReset = useAction(api.password.requestPasswordReset);
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await requestPasswordReset({ email: email.trim() });
    } catch {
      // Deliberately ignored: the response must not depend on the address.
    } finally {
      setBusy(false);
      setSent(true);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-dark-bg px-4 py-12">
      <Helmet>
        <title>Reset your password | CollegeGig</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <div className="card w-full max-w-md p-8">
        <Link to="/" className="flex items-center gap-3 mb-8">
          <div className="flex h-8 w-8 items-center justify-center rounded bg-ink-900 dark:bg-ink-50">
            <span className="pt-0.5 font-display text-[15px] text-[#F7F5EF] dark:text-ink-900">CG</span>
          </div>
          <span className="font-display text-[1.25rem] leading-none text-ink-900 dark:text-ink-50">CollegeGig</span>
        </Link>

        {sent ? (
          <div className="space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[var(--success-bd)] bg-[var(--success-bg)] text-lg text-[var(--success-fg)]">
              ✓
            </div>
            <h1 className="font-display text-[1.75rem] leading-tight text-ink-900 dark:text-ink-50">
              Check your email
            </h1>
            <p className="page-subtitle">
              If an account exists for <strong>{email.trim()}</strong>, we sent a reset link to it.
              The link works once and expires in 30 minutes.
            </p>
            <p className="hint">
              Nothing arrived? Check your spam folder, or send another link below.
            </p>
            <p className="hint">
              Signed up with Google? The link adds a password to your existing account,
              so you can still get in if Google sign-in is unavailable.
            </p>
            <button
              type="button"
              onClick={() => setSent(false)}
              className="btn-secondary w-full"
            >
              Send another link
            </button>
            <p className="text-center text-[0.8125rem] text-ink-500 dark:text-ink-400">
              <Link to="/" className="font-medium text-accent hover:underline dark:text-[var(--color-accent)]">
                Back to sign in
              </Link>
            </p>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <h1 className="font-display text-[1.75rem] leading-tight text-ink-900 dark:text-ink-50">
                Forgot your password?
              </h1>
              <p className="page-subtitle mt-1">
                Enter the email on your account and we&apos;ll send you a reset link.
              </p>
            </div>
            <div>
              <label htmlFor="reset-email" className="field-label mb-1">
                Email address
              </label>
              <input
                id="reset-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="input-field"
                placeholder="you@college.edu"
                autoComplete="email"
              />
            </div>
            <button type="submit" disabled={busy} className="btn-primary w-full">
              {busy ? "Sending…" : "Send reset link"}
            </button>
            <p className="text-center text-[0.8125rem] text-ink-500 dark:text-ink-400">
              <Link to="/" className="font-medium text-accent hover:underline dark:text-[var(--color-accent)]">
                Back to sign in
              </Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

export default ForgotPassword;
