/**
 * Single source of truth for the Convex deployment the frontend talks to.
 *
 * Production builds always target the production deployment. A Vercel
 * environment variable (for example a stale `VITE_CONVEX_URL`) can therefore
 * never redirect a production build at the dev backend, which is what happened
 * before this helper existed.
 *
 * Vercel preview builds (`VERCEL_ENV=preview`) must not use the production
 * database. They read `VITE_CONVEX_URL` and fail if it is missing or points at
 * the production deployment.
 *
 * Local development keeps using `VITE_CONVEX_URL` from `.env.local`, so
 * `npm run dev` still points at the dev deployment.
 */

/** Replaced at build time by `define` in vite.config.ts. */
declare const __VERCEL_ENV__: string | undefined;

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
  vercelEnv?: string | null;
}): string {
  if (options.isProductionBuild) {
    if (options.vercelEnv === "preview") {
      const url = options.configuredUrl?.trim();
      if (!url) {
        throw new Error(
          "[CollegeGig] VITE_CONVEX_URL is not set for this Vercel preview build. " +
            "Set it to the preview/dev Convex deployment URL."
        );
      }
      if (url === PRODUCTION_CONVEX_URL) {
        throw new Error(
          "[CollegeGig] VITE_CONVEX_URL must not point at the production Convex deployment " +
            "in a Vercel preview build. Set it to the preview/dev deployment instead."
        );
      }
      return url;
    }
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

/** Reads VITE_CONVEX_URL from the environment. */
function configuredConvexUrl(): string | undefined {
  return import.meta.env.VITE_CONVEX_URL as string | undefined;
}

/**
 * Reads the Vercel environment (`production`, `preview`, `development`).
 * Vite replaces `__VERCEL_ENV__` with `process.env.VERCEL_ENV` at build time
 * (see vite.config.ts).
 */
function configuredVercelEnv(): string | undefined {
  return typeof __VERCEL_ENV__ === "string" ? __VERCEL_ENV__ : undefined;
}

/** Resolves the deployment URL for the current build. */
export function getConvexUrl(): string {
  if (import.meta.env.PROD) {
    return resolveConvexUrl({
      isProductionBuild: true,
      vercelEnv: configuredVercelEnv(),
      configuredUrl: configuredConvexUrl(),
    });
  }
  return resolveConvexUrl({
    isProductionBuild: false,
    configuredUrl: configuredConvexUrl(),
  });
}
