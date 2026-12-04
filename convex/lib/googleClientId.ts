/**
 * Single source of truth for the Google OAuth client ID.
 *
 * `convex/auth.ts` (the provider) and `convex/auth.config.ts` (the audiences an
 * ID token may carry) both import this module, so they can never resolve
 * different values. If they disagreed, every Google ID token would fail
 * validation even though the credentials were right.
 *
 * Precedence — the same rule is stated in PRODUCTION.md, README.md and
 * .env.example:
 *
 *   1. `AUTH_GOOGLE_ID`         — the standard name; `@auth/core` itself builds
 *                                 it as `AUTH_${ID}_ID` from the provider id.
 *   2. `AUTH_GOOGLE_CLIENT_ID`  — legacy name used by this project's earlier
 *                                 docs. Read only when the standard name is
 *                                 empty, so existing deployments keep working.
 *
 * Unset or blank counts as absent. When both are set to different values the
 * standard name wins and a warning is logged, naming the variable to remove:
 * a stale value in the other name can never win silently.
 *
 * With neither name set the result is `undefined` and the Google provider is
 * left unconfigured, exactly as before.
 */

/** Standard variable, also read by @auth/core. */
export const GOOGLE_CLIENT_ID_ENV = "AUTH_GOOGLE_ID";

/** Legacy variable from this project's earlier setup docs. Fallback only. */
export const LEGACY_GOOGLE_CLIENT_ID_ENV = "AUTH_GOOGLE_CLIENT_ID";

/**
 * Google client IDs are `{project-number}-{hash}.apps.googleusercontent.com`.
 * A placeholder such as `changeme` or a truncated value would be accepted by
 * the provider and then rejected by Google itself, which shows the user an
 * `invalid_client` page instead of signing them in. Checking the shape here
 * lets the app treat a placeholder as "not configured" and keep the Google
 * button off the sign-in form.
 */
export function isPlausibleGoogleClientId(value: string | undefined): boolean {
  if (!value) return false;
  return /^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/i.test(value.trim());
}

// Static property names (not a loop over the constants above) let Convex's
// auth-config env validation see which variables this deployment depends on.
const standard = process.env["AUTH_GOOGLE_ID"]?.trim() || undefined;
const legacy = process.env["AUTH_GOOGLE_CLIENT_ID"]?.trim() || undefined;

if (standard && legacy && standard !== legacy) {
  console.warn(
    `[auth] ${GOOGLE_CLIENT_ID_ENV} and ${LEGACY_GOOGLE_CLIENT_ID_ENV} are both ` +
      `set and differ; using ${GOOGLE_CLIENT_ID_ENV}. Unset ` +
      `${LEGACY_GOOGLE_CLIENT_ID_ENV} so the two cannot disagree.`
  );
}

const resolved = standard ?? legacy;

if (resolved && !isPlausibleGoogleClientId(resolved)) {
  console.warn(
    `[auth] ${standard ? GOOGLE_CLIENT_ID_ENV : LEGACY_GOOGLE_CLIENT_ID_ENV} ` +
      `does not look like a Google OAuth client ID (expected ` +
      `"<number>-<hash>.apps.googleusercontent.com"). Google sign-in is ` +
      `disabled until a real client ID is set.`
  );
}

/** The client ID Google sign-in will use, or `undefined` when unconfigured. */
export const googleClientId: string | undefined = isPlausibleGoogleClientId(resolved)
  ? resolved
  : undefined;
