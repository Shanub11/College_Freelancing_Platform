/**
 * Single source of truth for the Convex deployment the frontend talks to.
 *
 * Production builds always target the production deployment. A Vercel
 * environment variable (for example a stale `VITE_CONVEX_URL`) can therefore
 * never redirect a production build at the dev backend, which is what happened
 * before this helper existed.
 *
 * Local development keeps using `VITE_CONVEX_URL` from `.env.local`, so
 * `npm run dev` still points at the dev deployment.
 */

/** The production Convex deployment that shipped builds must use. */
export const PRODUCTION_CONVEX_URL = "https://combative-rooster-745.convex.cloud";

/**
 * Pure resolver so the behaviour can be unit tested without a bundler.
 * Throws when a non-production build has no URL configured, matching the
 * previous fail-fast behaviour in main.tsx.
 */
export function resolveConvexUrl(options: {
  isProductionBuild: boolean;
  configuredUrl?: string | null;
}): string {
  if (options.isProductionBuild) {
    return PRODUCTION_CONVEX_URL;
  }

  const url = options.configuredUrl?.trim();
  if (!url) {
    throw new Error(
      "[CollegeGig] VITE_CONVEX_URL is not set. " +
        "Add it to your .env.local file: VITE_CONVEX_URL=https://your-deployment.convex.cloud"
    );
  }
  return url;
}

/**
 * Reads the development URL from the environment. Kept in its own function so
 * the production branch above stays free of any env reference and the dev
 * value is not pulled into a production bundle.
 */
function configuredDevUrl(): string | undefined {
  return import.meta.env.VITE_CONVEX_URL as string | undefined;
}

/** Resolves the deployment URL for the current build. */
export function getConvexUrl(): string {
  if (import.meta.env.PROD) {
    return resolveConvexUrl({ isProductionBuild: true });
  }
  return resolveConvexUrl({
    isProductionBuild: false,
    configuredUrl: configuredDevUrl(),
  });
}
