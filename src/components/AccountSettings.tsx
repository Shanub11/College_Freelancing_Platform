import { useState } from "react";
import { useQuery, useMutation, useAction } from "convex/react";
import { useAuthActions } from "@convex-dev/auth/react";
import { api } from "../../convex/_generated/api";
import { toast } from "sonner";
import { ConnectRazorpay } from "./ConnectRazorpay";
import {
  getPasswordProblems,
  getPasswordScore,
  PASSWORD_MIN_LENGTH,
} from "../../convex/lib/passwordPolicy";

/**
 * Settings tab: email verification, change email, change password and
 * account deletion (DPDP/GDPR self-service).
 */
export function AccountSettings({ profile }: { profile: any }) {
  const account = useQuery(api.accounts.getMyAccount);
  const { signOut } = useAuthActions();

  const sendOtp = useAction(api.verification.sendOtpEmail);
  const verifyEmail = useMutation(api.verification.verifyClientEmail);
  const requestEmailChange = useAction(api.accounts.requestEmailChange);
  const requestVerificationEmail = useMutation(api.emailVerification.requestVerificationEmail);
  const confirmEmailChange = useMutation(api.accounts.confirmEmailChange);
  const changePassword = useAction(api.accounts.changePassword);
  const deleteAccount = useAction(api.accounts.deleteAccount);
  const exportMyData = useAction(api.dataExport.exportMyData);
  const refreshPayoutStatus = useAction(api.paymentActions.refreshPayoutStatus);

  // Email verification
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);

  // Change email
  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [emailConfirm, setEmailConfirm] = useState("");
  const [emailOtp, setEmailOtp] = useState("");
  const [emailOtpSent, setEmailOtpSent] = useState(false);

  // Change password
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // Delete account
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteEmail, setDeleteEmail] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [showDelete, setShowDelete] = useState(false);

  const [busy, setBusy] = useState<string | null>(null);
  const problems = getPasswordProblems(newPassword);
  const score = getPasswordScore(newPassword);

  const handleSendOtp = async () => {
    if (!account?.email) return;
    setSendingOtp(true);
    try {
      await sendOtp({ email: account.email });
      setOtpSent(true);
      toast.success(`Verification code sent to ${account.email}`);
    } catch (err: any) {
      toast.error(err.message || "Could not send the verification code.");
    } finally {
      setSendingOtp(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!account?.email) return;
    setBusy("verify");
    try {
      const result = await verifyEmail({ email: account.email, otp: otp.trim() });
      if (!result.success) {
        toast.error(result.error || "Invalid code.");
        return;
      }
      toast.success("Email verified!");
      setOtp("");
      setOtpSent(false);
    } catch (err: any) {
      toast.error(err.message || "Invalid code.");
    } finally {
      setBusy(null);
    }
  };

  const handleRequestEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("request-email");
    try {
      await requestEmailChange({
        newEmail: newEmail.trim(),
        password: emailPassword || undefined,
        confirmEmail: emailConfirm || undefined,
      });
      setEmailPassword("");
      setEmailConfirm("");
      setEmailOtpSent(true);
      toast.success("Confirmation code sent to your new email.");
    } catch (err: any) {
      toast.error(err.message || "Could not start the email change.");
    } finally {
      setBusy(null);
    }
  };

  const handleResendVerificationLink = async () => {
    setBusy("verify-link");
    try {
      await requestVerificationEmail({});
      toast.success(
        "If your email still needs verifying, a new link is on its way. Check your spam folder too."
      );
    } catch (err: any) {
      toast.error(err.message || "Could not send the verification link.");
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("confirm-email");
    try {
      const result = await confirmEmailChange({ newEmail: newEmail.trim(), otp: emailOtp.trim() });
      if (!result.success) {
        toast.error(result.error || "Could not confirm the email change.");
        return;
      }
      toast.success("Email updated.");
      setNewEmail("");
      setEmailOtp("");
      setEmailOtpSent(false);
    } catch (err: any) {
      toast.error(err.message || "Could not confirm the email change.");
    } finally {
      setBusy(null);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword !== confirmPassword) {
      toast.error("New passwords do not match.");
      return;
    }
    if (problems.length > 0) {
      toast.error(problems[0]);
      return;
    }
    setBusy("password");
    try {
      await changePassword({ currentPassword, newPassword });
      toast.success("Password changed. Other devices were signed out.");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
    } catch (err: any) {
      toast.error(err.message || "Could not change your password.");
    } finally {
      setBusy(null);
    }
  };

  const handleExport = async () => {
    setBusy("export");
    try {
      const data = await exportMyData({});
      const blob = new Blob([JSON.stringify(data, null, 2)], {
        type: "application/json",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `collegegig-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success("Your data export has been downloaded.");
    } catch (err: any) {
      toast.error(err.message || "Could not export your data.");
    } finally {
      setBusy(null);
    }
  };

  const handleDelete = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("delete");
    try {
      await deleteAccount({
        confirmation: deleteConfirmation,
        password: deletePassword || undefined,
        confirmEmail: deleteEmail || undefined,
      });
    } catch (err: any) {
      toast.error(err.message || "Could not delete your account.");
      setBusy(null);
      return;
    }

    // The account is already gone; its sessions were invalidated server-side,
    // so signing out may reject. Either way, leave the dashboard.
    toast.success("Your account has been deleted.");
    try {
      await signOut();
    } catch {
      // Ignored: the session no longer exists.
    }
    window.location.assign("/");
  };

  if (account === undefined) {
    return <div className="text-[0.875rem] text-ink-500 dark:text-ink-400">Loading account…</div>;
  }
  if (account === null) {
    return <div className="text-[0.875rem] text-ink-500 dark:text-ink-400">Not signed in.</div>;
  }

  const isFreelancer = profile?.userType === "freelancer";

  return (
    <div className="max-w-3xl space-y-5">
      <header>
        <h1 className="page-title">Account settings</h1>
        <p className="page-subtitle">Manage your login email, password and account data.</p>
      </header>

      {/* Email verification */}
      <section className="card">
        <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 sm:px-6">
          <div className="min-w-0">
            <h2 className="section-title">Email address</h2>
            <p className="mt-1 truncate text-[0.875rem] text-ink-600 dark:text-ink-300">
              {account.email || "No email on file"}
            </p>
          </div>
          <span className={account.emailVerified ? "badge-success" : "badge-warning"}>
            {account.emailVerified ? "Verified" : "Not verified"}
          </span>
        </div>

        {!account.emailVerified && (
          <div className="border-t border-ink-200 px-5 py-4 dark:border-dark-border sm:px-6">
            <p className="text-[0.8125rem] leading-relaxed text-ink-600 dark:text-ink-300">
              {isFreelancer
                ? "Verify this email so clients can reach you and you can receive payouts."
                : "Verify this email before placing orders or hiring freelancers."}
            </p>
            {!otpSent ? (
              <div className="mt-3 flex flex-wrap gap-2">
                <button
                  onClick={handleSendOtp}
                  disabled={sendingOtp || !account.email}
                  className="btn-primary btn-sm"
                >
                  {sendingOtp ? "Sending…" : "Send verification code"}
                </button>
                <button
                  type="button"
                  onClick={handleResendVerificationLink}
                  disabled={busy === "verify-link" || !account.email}
                  className="btn-secondary btn-sm"
                >
                  {busy === "verify-link" ? "Sending…" : "Email me a link"}
                </button>
              </div>
            ) : (
              <form onSubmit={handleVerify} className="mt-3 flex flex-col gap-2 sm:flex-row">
                <input
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  inputMode="numeric"
                  placeholder="6-digit code"
                  className="input-field sm:max-w-[200px]"
                  required
                />
                <button type="submit" disabled={busy === "verify"} className="btn-primary btn-sm">
                  {busy === "verify" ? "Verifying…" : "Verify email"}
                </button>
              </form>
            )}
          </div>
        )}

        {/* Change email */}
        <div className="border-t border-ink-200 px-5 py-4 dark:border-dark-border sm:px-6">
          <h3 className="text-[0.875rem] font-medium text-ink-900 dark:text-ink-50">Change email address</h3>
          <p className="hint mt-1">
            Your current email stays active until you confirm the new one. Both addresses are
            notified when the change completes.
          </p>
          {!emailOtpSent ? (
            <form onSubmit={handleRequestEmailChange} className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="new@college.edu"
                className="input-field"
                required
              />
              {account.hasPassword ? (
                <input
                  type="password"
                  value={emailPassword}
                  onChange={(e) => setEmailPassword(e.target.value)}
                  placeholder="Current password"
                  className="input-field sm:max-w-[200px]"
                  autoComplete="current-password"
                  required
                />
              ) : (
                <input
                  type="email"
                  value={emailConfirm}
                  onChange={(e) => setEmailConfirm(e.target.value)}
                  placeholder={`Type your current email (${account.email ?? ""})`}
                  className="input-field sm:max-w-[240px]"
                  autoComplete="email"
                  required
                />
              )}
              <button type="submit" disabled={busy === "request-email"} className="btn-secondary btn-sm shrink-0 whitespace-nowrap">
                {busy === "request-email" ? "Sending…" : "Send code"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleConfirmEmailChange} className="mt-3 flex flex-col gap-2 sm:flex-row">
              <input
                value={emailOtp}
                onChange={(e) => setEmailOtp(e.target.value)}
                inputMode="numeric"
                placeholder={`Code sent to ${newEmail}`}
                className="input-field"
                required
              />
              <button type="submit" disabled={busy === "confirm-email"} className="btn-primary btn-sm shrink-0 whitespace-nowrap">
                {busy === "confirm-email" ? "Confirming…" : "Confirm change"}
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Payouts (freelancers) */}
      {isFreelancer && (
        <section className="card">
          <div className="flex flex-wrap items-start justify-between gap-3 px-5 py-4 dark:border-dark-border sm:px-6">
            <div>
              <h2 className="section-title">Payouts</h2>
              <p className="section-note mt-1">
                Link your bank account through Razorpay so clients can hire you and you get paid.
              </p>
            </div>
            <span className={profile?.isPayoutReady ? "badge-success" : "badge-warning"}>
              {profile?.isPayoutReady ? "Payouts active" : "Setup required"}
            </span>
          </div>
          <div className="border-t border-ink-200 px-5 py-4 dark:border-dark-border sm:px-6">
            <p className="text-[0.8125rem] leading-relaxed text-ink-600 dark:text-ink-300">
              {profile?.isPayoutReady
                ? `Your bank account is linked${
                    profile?.bankAccountLast4 ? ` (\u2022\u2022\u2022\u2022 ${profile.bankAccountLast4})` : ""
                  }. Update it below if your details change.`
                : profile?.payoutOnboardingStatus === "pending"
                  ? "Your bank details are pending Razorpay review. You can be hired once they are activated."
                  : "You cannot be hired until Razorpay verifies your bank details. Start below."}
            </p>
            <div className="mt-4">
              <ConnectRazorpay userId={profile?.userId} />
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={async () => {
                  setBusy("payout-refresh");
                  try {
                    const result = await refreshPayoutStatus({});
                    toast.success(
                      result.isPayoutReady
                        ? "Payouts are active — clients can hire you now."
                        : `Razorpay status: ${result.status}. This page will update once it is activated.`
                    );
                  } catch (err: any) {
                    toast.error(err.message || "Could not refresh payout status.");
                  } finally {
                    setBusy(null);
                  }
                }}
                disabled={busy === "payout-refresh" || !profile?.razorpayAccountId}
                className="btn-secondary btn-sm"
              >
                {busy === "payout-refresh" ? "Checking…" : "Refresh payout status"}
              </button>
              <p className="hint">
                Finished onboarding in Razorpay? Refresh here so hiring unlocks without a
                re-login.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Change password */}
      <section className="card">
        <div className="px-5 py-4 sm:px-6">
          <h2 className="section-title">Password</h2>
          {!account.hasPassword ? (
            <p className="section-note mt-2">
              Your account signs in with Google, so there is no password to change.
            </p>
          ) : (
            <form onSubmit={handleChangePassword} className="mt-4 space-y-3">
              <input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                placeholder="Current password"
                className="input-field"
                autoComplete="current-password"
                required
              />
              <div>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder={`New password (min ${PASSWORD_MIN_LENGTH} characters)`}
                  className="input-field"
                  autoComplete="new-password"
                  required
                />
                {newPassword && (
                  <div className="mt-2.5">
                    <div className="flex gap-1" aria-hidden="true">
                      {[0, 1, 2, 3].map((i) => (
                        <div
                          key={i}
                          className={`h-1 flex-1 rounded-full transition-colors ${
                            score > i
                              ? score >= 3
                                ? "bg-success-500"
                                : score === 2
                                  ? "bg-warning-500"
                                  : "bg-danger-500"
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
              <input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder="Confirm new password"
                className="input-field"
                autoComplete="new-password"
                required
              />
              {confirmPassword && confirmPassword !== newPassword && (
                <p className="text-[0.75rem] text-[var(--danger-fg)]">Passwords do not match.</p>
              )}
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <button
                  type="submit"
                  disabled={busy === "password" || problems.length > 0 || newPassword !== confirmPassword}
                  className="btn-primary"
                >
                  {busy === "password" ? "Updating…" : "Change password"}
                </button>
                <p className="hint">Changing your password signs you out on all other devices.</p>
              </div>
            </form>
          )}
        </div>
      </section>

      {/* Data export */}
      <section className="card px-5 py-4 sm:px-6">
        <h2 className="section-title">Your data</h2>
        <p className="section-note mt-2">
          Download everything CollegeGig stores about you — profile, gigs, projects, orders,
          reviews, payments and chat messages — as a JSON file.
        </p>
        <button
          type="button"
          onClick={handleExport}
          disabled={busy === "export"}
          className="btn-secondary mt-4"
        >
          {busy === "export" ? "Preparing…" : "Download my data"}
        </button>
      </section>

      {/* Danger zone */}
      <section className="card border-[var(--danger-bd)]">
        <div className="px-5 py-4 sm:px-6">
          <h2 className="text-[1.0625rem] font-semibold text-[var(--danger-fg)]">Delete account</h2>
          <p className="section-note mt-2">
            This permanently removes your login and personal data (name, bio, bank details,
            student ID, portfolio files), deactivates your gigs and sessions. Orders and
            payments you were part of are kept anonymized because we are required to retain
            financial records. You cannot have active orders.
          </p>
          {!showDelete ? (
            <button
              onClick={() => setShowDelete(true)}
              className="btn-danger-quiet mt-4"
            >
              Delete my account
            </button>
          ) : (
            <form onSubmit={handleDelete} className="mt-4 space-y-3">
              {account.hasPassword ? (
                <input
                  type="password"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  placeholder="Your password"
                  className="input-field"
                  autoComplete="current-password"
                  required
                />
              ) : (
                <input
                  type="email"
                  value={deleteEmail}
                  onChange={(e) => setDeleteEmail(e.target.value)}
                  placeholder={`Type your account email (${account.email ?? ""})`}
                  className="input-field"
                  autoComplete="email"
                  required
                />
              )}
              <input
                value={deleteConfirmation}
                onChange={(e) => setDeleteConfirmation(e.target.value)}
                placeholder="Type DELETE to confirm"
                className="input-field"
                required
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="submit"
                  disabled={busy === "delete" || deleteConfirmation.trim().toUpperCase() !== "DELETE"}
                  className="btn-danger"
                >
                  {busy === "delete" ? "Deleting…" : "Permanently delete"}
                </button>
                <button
                  type="button"
                  onClick={() => setShowDelete(false)}
                  className="btn-ghost"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>
      </section>
    </div>
  );
}

export default AccountSettings;
