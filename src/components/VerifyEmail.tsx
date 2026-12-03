import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import { Helmet } from "react-helmet-async";

/**
 * Landing page for the signup verification link (`/verify-email?token=...`).
 *
 * The token is single-use and authorises the update, so this page works whether
 * or not the visitor happens to be signed in.
 */
export function VerifyEmail() {
  const [searchParams] = useSearchParams();
  const verifyEmailToken = useMutation(api.emailVerificationActions.verifyEmailToken);
  const token = searchParams.get("token")?.trim() ?? "";

  const [state, setState] = useState<"verifying" | "done" | "error">(
    token ? "verifying" : "error"
  );
  const [error, setError] = useState(
    token ? "" : "This page needs the link from your verification email."
  );
  const started = useRef(false);

  useEffect(() => {
    if (!token || started.current) return;
    started.current = true;
    verifyEmailToken({ token })
      .then(() => setState("done"))
      .catch((err: any) => {
        setError(String(err?.message ?? "This verification link could not be used."));
        setState("error");
      });
  }, [token, verifyEmailToken]);

  return (
    <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-dark-bg px-4 py-12">
      <Helmet>
        <title>Verify your email | CollegeGig</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <div className="card w-full max-w-md p-8">
        <Link to="/" className="flex items-center gap-3 mb-8">
          <div className="flex h-8 w-8 items-center justify-center rounded bg-ink-900 dark:bg-ink-50">
            <span className="pt-0.5 font-display text-[15px] text-[#F7F5EF] dark:text-ink-900">CG</span>
          </div>
          <span className="font-display text-[1.25rem] leading-none text-ink-900 dark:text-ink-50">CollegeGig</span>
        </Link>

        {state === "verifying" && (
          <div className="space-y-3">
            <h1 className="font-display text-[1.75rem] leading-tight text-ink-900 dark:text-ink-50">
              Verifying your email
            </h1>
            <p className="page-subtitle">One moment…</p>
          </div>
        )}

        {state === "done" && (
          <div className="space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-[var(--success-bd)] bg-[var(--success-bg)] text-lg text-[var(--success-fg)]">
              ✓
            </div>
            <h1 className="font-display text-[1.75rem] leading-tight text-ink-900 dark:text-ink-50">
              Email verified
            </h1>
            <p className="page-subtitle">
              Your address is confirmed. You can now post projects and place orders.
            </p>
            <Link to="/dashboard" className="btn-primary w-full">
              Go to dashboard
            </Link>
          </div>
        )}

        {state === "error" && (
          <div className="space-y-4">
            <h1 className="font-display text-[1.75rem] leading-tight text-ink-900 dark:text-ink-50">
              Couldn’t verify this link
            </h1>
            <p className="page-subtitle">{error}</p>
            <p className="hint">
              Links expire after 24 hours and work once. Sign in and open Dashboard →
              Account Settings to send a fresh one.
            </p>
            <Link to="/" className="btn-primary w-full">
              Back to sign in
            </Link>
          </div>
        )}
      </div>
    </div>
  );
}

export default VerifyEmail;
