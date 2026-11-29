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
  const confirmEmailChange = useMutation(api.accounts.confirmEmailChange);
  const changePassword = useAction(api.accounts.changePassword);
  const deleteAccount = useAction(api.accounts.deleteAccount);
  const exportMyData = useAction(api.dataExport.exportMyData);

  // Email verification
  const [otp, setOtp] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [sendingOtp, setSendingOtp] = useState(false);

  // Change email
  const [newEmail, setNewEmail] = useState("");
  const [emailOtp, setEmailOtp] = useState("");
  const [emailOtpSent, setEmailOtpSent] = useState(false);

  // Change password
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  // Delete account
  const [deletePassword, setDeletePassword] = useState("");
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
      await verifyEmail({ email: account.email, otp: otp.trim() });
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
      await requestEmailChange({ newEmail: newEmail.trim() });
      setEmailOtpSent(true);
      toast.success("Confirmation code sent to your new email.");
    } catch (err: any) {
      toast.error(err.message || "Could not start the email change.");
    } finally {
      setBusy(null);
    }
  };

  const handleConfirmEmailChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy("confirm-email");
    try {
      await confirmEmailChange({ newEmail: newEmail.trim(), otp: emailOtp.trim() });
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
    return <div className="text-sm text-gray-500 dark:text-gray-400">Loading account…</div>;
  }
  if (account === null) {
    return <div className="text-sm text-gray-500 dark:text-gray-400">Not signed in.</div>;
  }

  const isFreelancer = profile?.userType === "freelancer";

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="font-display text-[2rem] leading-tight text-gray-900 dark:text-white">Account settings</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
          Manage your login email, password and account data.
        </p>
      </div>

      {/* Email verification */}
      <section className="card p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="font-bold text-gray-900 dark:text-white">Email address</h2>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
              {account.email || "No email on file"}
            </p>
          </div>
          <span
            className={`text-xs font-semibold px-3 py-1 rounded-full ${
              account.emailVerified
                ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                : "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400"
            }`}
          >
            {account.emailVerified ? "Verified" : "Not verified"}
          </span>
        </div>

        {!account.emailVerified && (
          <div className="mt-4 border-t border-gray-100 dark:border-dark-border pt-4">
            <p className="text-sm text-gray-600 dark:text-gray-300">
              {isFreelancer
                ? "Verify this email so clients can reach you and you can receive payouts."
                : "Verify this email before placing orders or hiring freelancers."}
            </p>
            {!otpSent ? (
              <button
                onClick={handleSendOtp}
                disabled={sendingOtp || !account.email}
                className="btn-primary mt-3 !py-2 !px-4 !text-sm disabled:opacity-50"
              >
                {sendingOtp ? "Sending…" : "Send verification code"}
              </button>
            ) : (
              <form onSubmit={handleVerify} className="flex flex-col sm:flex-row gap-2 mt-3">
                <input
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  inputMode="numeric"
                  placeholder="6-digit code"
                  className="input-field sm:max-w-[200px]"
                  required
                />
                <button type="submit" disabled={busy === "verify"} className="btn-primary !py-2 !px-4 !text-sm disabled:opacity-50">
                  {busy === "verify" ? "Verifying…" : "Verify email"}
                </button>
              </form>
            )}
          </div>
        )}

        {/* Change email */}
        <div className="mt-5 border-t border-gray-100 dark:border-dark-border pt-4">
          <h3 className="font-semibold text-sm text-gray-900 dark:text-white">Change email address</h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
            Your current email stays active until you confirm the new one.
          </p>
          {!emailOtpSent ? (
            <form onSubmit={handleRequestEmailChange} className="flex flex-col sm:flex-row gap-2 mt-2">
              <input
                type="email"
                value={newEmail}
                onChange={(e) => setNewEmail(e.target.value)}
                placeholder="new@college.edu"
                className="input-field"
                required
              />
              <button type="submit" disabled={busy === "request-email"} className="btn-secondary !py-2 !px-4 !text-sm whitespace-nowrap disabled:opacity-50">
                {busy === "request-email" ? "Sending…" : "Send code"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleConfirmEmailChange} className="flex flex-col sm:flex-row gap-2 mt-2">
              <input
                value={emailOtp}
                onChange={(e) => setEmailOtp(e.target.value)}
                inputMode="numeric"
                placeholder={`Code sent to ${newEmail}`}
                className="input-field"
                required
              />
              <button type="submit" disabled={busy === "confirm-email"} className="btn-primary !py-2 !px-4 !text-sm disabled:opacity-50">
                {busy === "confirm-email" ? "Confirming…" : "Confirm change"}
              </button>
            </form>
          )}
        </div>
      </section>

      {/* Payouts (freelancers) */}
      {isFreelancer && (
        <section className="card p-6">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 className="font-bold text-gray-900 dark:text-white">Payouts</h2>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
                Link your bank account through Razorpay so clients can hire you and you get paid.
              </p>
            </div>
            <span
              className={`text-xs font-semibold px-3 py-1 rounded-full ${
                profile?.isPayoutReady
                  ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400"
                  : "bg-yellow-100 text-yellow-800 dark:bg-yellow-900/30 dark:text-yellow-400"
              }`}
            >
              {profile?.isPayoutReady ? "Payouts active" : "Setup required"}
            </span>
          </div>
          <p className="text-sm text-gray-600 dark:text-gray-300 mt-3">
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
        </section>
      )}

      {/* Change password */}
      <section className="card p-6">
        <h2 className="font-bold text-gray-900 dark:text-white">Password</h2>
        {!account.hasPassword ? (
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-2">
            Your account signs in with Google, so there is no password to change.
          </p>
        ) : (
          <form onSubmit={handleChangePassword} className="space-y-3 mt-3">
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
              <p className="text-xs text-red-600">Passwords do not match.</p>
            )}
            <button
              type="submit"
              disabled={busy === "password" || problems.length > 0 || newPassword !== confirmPassword}
              className="btn-primary !py-2.5 !px-5 !text-sm disabled:opacity-50"
            >
              {busy === "password" ? "Updating…" : "Change password"}
            </button>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              Changing your password signs you out on all other devices.
            </p>
          </form>
        )}
      </section>

      {/* Data export */}
      <section className="card p-6">
        <h2 className="font-bold text-gray-900 dark:text-white">Your data</h2>
        <p className="text-sm text-gray-600 dark:text-gray-300 mt-2">
          Download everything CollegeGig stores about you — profile, gigs, projects, orders,
          reviews, payments and chat messages — as a JSON file.
        </p>
        <button
          type="button"
          onClick={handleExport}
          disabled={busy === "export"}
          className="btn-secondary !py-2.5 !px-5 !text-sm mt-4 disabled:opacity-50"
        >
          {busy === "export" ? "Preparing…" : "Download my data"}
        </button>
      </section>

      {/* Danger zone */}
      <section className="card p-6 border-red-200 dark:border-red-900/40">
        <h2 className="font-bold text-red-700 dark:text-red-400">Delete account</h2>
        <p className="text-sm text-gray-600 dark:text-gray-300 mt-2">
          This permanently removes your login and personal data (name, bio, bank details,
          student ID). Orders and payments you were part of are kept anonymized because we
          are required to retain financial records. You cannot have active orders.
        </p>
        {!showDelete ? (
          <button
            onClick={() => setShowDelete(true)}
            className="mt-4 px-4 py-2 rounded-lg text-sm font-medium bg-red-600 text-white hover:bg-red-700"
          >
            Delete my account
          </button>
        ) : (
          <form onSubmit={handleDelete} className="space-y-3 mt-4">
            {account.hasPassword && (
              <input
                type="password"
                value={deletePassword}
                onChange={(e) => setDeletePassword(e.target.value)}
                placeholder="Your password"
                className="input-field"
                autoComplete="current-password"
                required
              />
            )}
            <input
              value={deleteConfirmation}
              onChange={(e) => setDeleteConfirmation(e.target.value)}
              placeholder='Type DELETE to confirm'
              className="input-field"
              required
            />
            <div className="flex gap-2">
              <button
                type="submit"
                disabled={busy === "delete" || deleteConfirmation.trim().toUpperCase() !== "DELETE"}
                className="px-4 py-2 rounded-lg text-sm font-semibold bg-red-600 text-white hover:bg-red-700 disabled:opacity-50"
              >
                {busy === "delete" ? "Deleting…" : "Permanently delete"}
              </button>
              <button
                type="button"
                onClick={() => setShowDelete(false)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-dark-surface-2"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
}

export default AccountSettings;
