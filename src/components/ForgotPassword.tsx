import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuthActions } from "@convex-dev/auth/react";
import { useAction } from "convex/react";
import { api } from "../../convex/_generated/api";
import { toast } from "sonner";
import { Helmet } from "react-helmet-async";
import {
  getPasswordProblems,
  getPasswordScore,
  PASSWORD_MIN_LENGTH,
} from "../../convex/lib/passwordPolicy";

/**
 * Two-step password reset.
 *
 * Uses Convex Auth's built-in `Password` reset flow: the reset code is created,
 * single-use and expires after 15 minutes. The email is sent by
 * `convex/password.ts` over Brevo.
 */
export function ForgotPassword() {
  const { signIn } = useAuthActions();
  const requestResetCode = useAction(api.accounts.requestPasswordResetCode);
  const [step, setStep] = useState<"request" | "verify" | "done">("request");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);

  const problems = getPasswordProblems(newPassword);
  const score = getPasswordScore(newPassword);

  const requestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      // The reset request runs on the server so an unknown email never comes
      // back as a rejected call; the UI below is identical either way.
      await requestResetCode({ email: email.trim() });
      setStep("verify");
      toast.success("If an account exists for this email, a reset code is on its way.");
    } catch {
      // Never reveal whether the email exists.
      setStep("verify");
      toast.success("If an account exists for this email, a reset code is on its way.");
    } finally {
      setBusy(false);
    }
  };

  const resetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error("Passwords do not match.");
      return;
    }
    if (problems.length > 0) {
      toast.error(problems[0]);
      return;
    }
    setBusy(true);
    try {
      await signIn("password", {
        email: email.trim(),
        code: code.trim(),
        newPassword,
        flow: "reset-verification",
      });
      setStep("done");
      toast.success("Password updated. You can sign in now.");
    } catch {
      toast.error("That code is invalid or has expired. Request a new one.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-dark-bg px-4 py-12">
      <Helmet>
        <title>Reset your password | CollegeGig</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <div className="w-full max-w-md bg-white dark:bg-dark-surface rounded-2xl shadow-xl border border-gray-100 dark:border-dark-border p-8">
        <Link to="/" className="flex items-center gap-3 mb-8">
          <div className="w-10 h-10 bg-primary-600 rounded-xl flex items-center justify-center">
            <span className="text-white font-bold">CG</span>
          </div>
          <span className="text-xl font-bold text-gray-900 dark:text-white">CollegeGig</span>
        </Link>

        {step === "request" && (
          <form onSubmit={requestCode} className="space-y-5">
            <div>
              <h1 className="font-display text-[2rem] leading-tight text-gray-900 dark:text-white">Forgot your password?</h1>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                Enter the email on your account and we'll email you a reset code.
              </p>
            </div>
            <div>
              <label htmlFor="reset-email" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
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
            <button type="submit" disabled={busy} className="btn-primary w-full !py-3 disabled:opacity-50">
              {busy ? "Sending…" : "Send reset code"}
            </button>
            <p className="text-center text-sm text-gray-500 dark:text-gray-400">
              <Link to="/" className="text-primary-600 hover:underline font-medium">Back to sign in</Link>
            </p>
          </form>
        )}

        {step === "verify" && (
          <form onSubmit={resetPassword} className="space-y-5">
            <div>
              <h1 className="font-display text-[2rem] leading-tight text-gray-900 dark:text-white">Enter your reset code</h1>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                We sent a code to <strong>{email}</strong>. It expires in 15 minutes.
              </p>
            </div>
            <div>
              <label htmlFor="reset-code" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Reset code
              </label>
              <input
                id="reset-code"
                required
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="input-field text-center font-semibold"
                placeholder="Reset code"
                autoComplete="one-time-code"
              />
            </div>
            <div>
              <label htmlFor="new-password" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                New password
              </label>
              <input
                id="new-password"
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
                              ? "bg-green-500"
                              : score === 2
                                ? "bg-yellow-500"
                                : "bg-red-500"
                            : "bg-gray-200 dark:bg-dark-border"
                        }`}
                      />
                    ))}
                  </div>
                  <ul className="mt-2 text-xs space-y-0.5">
                    {problems.length === 0 ? (
                      <li className="text-green-600 dark:text-green-400">Strong password ✓</li>
                    ) : (
                      problems.map((problem) => (
                        <li key={problem} className="text-gray-500 dark:text-gray-400">• {problem}</li>
                      ))
                    )}
                  </ul>
                </div>
              )}
            </div>
            <div>
              <label htmlFor="confirm-password" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                Confirm new password
              </label>
              <input
                id="confirm-password"
                type="password"
                required
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                className="input-field"
                autoComplete="new-password"
              />
              {confirmPassword && confirmPassword !== newPassword && (
                <p className="mt-1 text-xs text-red-600">Passwords do not match.</p>
              )}
            </div>
            <button
              type="submit"
              disabled={busy || problems.length > 0 || newPassword !== confirmPassword}
              className="btn-primary w-full !py-3 disabled:opacity-50"
            >
              {busy ? "Updating…" : "Set new password"}
            </button>
            <button
              type="button"
              onClick={() => setStep("request")}
              className="w-full text-sm text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200"
            >
              Didn't get the code? Send it again
            </button>
          </form>
        )}

        {step === "done" && (
          <div className="text-center space-y-4">
            <div className="mx-auto w-14 h-14 rounded-full bg-green-100 text-green-600 flex items-center justify-center text-2xl">✓</div>
            <h1 className="font-display text-[2rem] leading-tight text-gray-900 dark:text-white">Password updated</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">
              All other devices have been signed out. Sign in with your new password.
            </p>
            <Link to="/" className="btn-primary w-full !py-3 inline-block">Go to sign in</Link>
          </div>
        )}
      </div>
    </div>
  );
}

export default ForgotPassword;
