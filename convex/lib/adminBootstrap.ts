declare const process: { env: Record<string, string | undefined> };

/**
 * Bootstrap admins via the ADMIN_EMAILS env var (comma separated).
 * Set it in Convex Dashboard → Settings → Environment Variables, e.g.
 *   ADMIN_EMAILS=founder@collegegig.in,ops@collegegig.in
 * This is the supported way to create the first admin without editing data
 * by hand; once a profile has isAdmin: true the env var is no longer needed
 * for that user.
 *
 * The env var only applies to a verified address: a signup that typed an
 * admin email but never proved the inbox must not get admin access.
 *
 * Both `profiles.checkIsAdmin` (the UI gate) and `adminHelpers.checkIsAdminById`
 * (the backend guard) must use this, otherwise a bootstrapped admin sees the
 * admin panel but every admin query and mutation is rejected.
 */
export function isBootstrapAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const allowList = (process.env.ADMIN_EMAILS || "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return allowList.includes(email.toLowerCase());
}

export type BootstrapAdminUser =
  | { email?: string | null; emailVerificationTime?: number }
  | null
  | undefined;

/** True only when the user's address is in ADMIN_EMAILS and is verified. */
export function isBootstrapAdminUser(user: BootstrapAdminUser): boolean {
  if (!user) return false;
  if (user.emailVerificationTime === undefined) return false;
  return isBootstrapAdminEmail(user.email);
}
