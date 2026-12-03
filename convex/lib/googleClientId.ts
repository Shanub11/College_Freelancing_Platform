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

/** The client ID Google sign-in will use, or `undefined` when unconfigured. */
export const googleClientId: string | undefined = standard ?? legacy;
