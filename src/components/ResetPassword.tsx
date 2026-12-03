import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { useAction } from "convex/react";
import { api } from "../../convex/_generated/api";
import { toast } from "sonner";
import { Helmet } from "react-helmet-async";
import {
  getPasswordProblems,
  getPasswordScore,
  PASSWORD_MIN_LENGTH,
} from "../../convex/lib/passwordPolicy";
import { friendlyResetError } from "../lib/resetErrors";

/**
 * Completion page for an emailed reset link (`/reset-password?token=...`).
 * On success every session is invalidated server-side, so the user is sent to
 * the sign-in screen with a confirmation.
 */
export function ResetPassword() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const resetPassword = useAction(api.password.resetPassword);
  const token = searchParams.get("token")?.trim() ?? "";

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const problems = getPasswordProblems(newPassword);
  const score = getPasswordScore(newPassword);
  const mismatch = confirmPassword.length > 0 && confirmPassword !== newPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (newPassword !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }
    if (problems.length > 0) {
      setError(problems[0]);
      return;
    }

    setBusy(true);
    try {
      await resetPassword({ token, newPassword });
      toast.success("Password updated. Sign in with your new password.");
      navigate("/?reset=success", { replace: true });
    } catch (err: any) {
      setError(friendlyResetError(String(err?.message ?? "")));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-dark-bg px-4 py-12">
      <Helmet>
        <title>Choose a new password | CollegeGig</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <div className="card w-full max-w-md p-8">
        <Link to="/" className="flex items-center gap-3 mb-8">
          <div className="flex h-8 w-8 items-center justify-center rounded bg-ink-900 dark:bg-ink-50">
            <span className="pt-0.5 font-display text-[15px] text-[#F7F5EF] dark:text-ink-900">CG</span>
          </div>
          <span className="font-display text-[1.25rem] leading-none text-ink-900 dark:text-ink-50">CollegeGig</span>
        </Link>

        {!token ? (
          <div className="space-y-4">
            <h1 className="font-display text-[1.75rem] leading-tight text-ink-900 dark:text-ink-50">
              Reset link missing
            </h1>
            <p className="page-subtitle">
              This page needs the link from your reset email. Open that link, or request a new one.
            </p>
            <Link to="/forgot-password" className="btn-primary w-full">
              Request a new link
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <h1 className="font-display text-[1.75rem] leading-tight text-ink-900 dark:text-ink-50">
                Choose a new password
              </h1>
              <p className="page-subtitle mt-1">
                Your reset link works once and expires 30 minutes after it was requested.
              </p>
            </div>

            <div>
              <label htmlFor="reset-new-password" className="field-label mb-1">
                New password
              </label>
              <input
                id="reset-new-password"
                type="password"
                required
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="input-field"
                placeholder={`At least ${PASSWORD_MIN_LENGTH} characters`}
                autoComplete="new-password"
              />
              {newPassword && (
                <div className="mt-2">
                  <div className="flex gap-1" aria-hidden="true">
                    {[0, 1, 2, 3].map((i) => (
                      <div
                        key={i}
                        className={`h-1.5 flex-1 rounded-full ${
                          score > i
                            ? score >= 3
                              ? "bg-[var(--success-fg)]"
                              : score === 2
                                ? "bg-[var(--warning-fg)]"
                                : "bg-[var(--danger-fg)]"
                            : "bg-ink-200 dark:bg-dark-border"
                        }`}
                      />
                    ))}
                  </div>
                  <ul className="mt-2 space-y-0.5 text-[0.75rem]">
                    {problems.length === 0 ? (
                      <li className="text-[var(--success-fg)]">Strong password</li>
                    ) : (
                      problems.map((problem) => (
                        <li key={problem} className="text-ink-500 dark:text-ink-400">· {problem}</li>
                      ))
                    )}
                  </ul>
                </div>
              )}
            </div>

            <div>
              <label htmlFor="reset-confirm-password" className="field-label mb-1">
                Confirm new password
              </label>
              <input
                id="reset-confirm-password"
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="input-field"
                autoComplete="new-password"
              />
              {mismatch && (
                <p className="hint mt-1 text-[var(--danger-fg)]">Passwords do not match.</p>
              )}
            </div>

            {error && (
              <div className="alert-danger" role="alert">
                {error}
              </div>
            )}

            <button
              type="submit"
              disabled={busy || problems.length > 0 || newPassword !== confirmPassword}
              className="btn-primary w-full"
            >
              {busy ? "Updating…" : "Set new password"}
            </button>

            <p className="text-center text-[0.8125rem] text-ink-500 dark:text-ink-400">
              Link expired or already used?{" "}
              <Link
                to="/forgot-password"
                className="font-medium text-accent hover:underline dark:text-[var(--color-accent)]"
              >
                Request a new one
              </Link>
            </p>
          </form>
        )}
      </div>
    </div>
  );
}

export default ResetPassword;
