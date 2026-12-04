import { googleClientId, isPlausibleGoogleClientId } from "./googleClientId";

/**
 * Whether Google sign-in can actually complete.
 *
 * Both halves are required: a real client ID (the shape check in
 * `./googleClientId` rejects placeholders) and the client secret that
 * `@auth/core` reads from `AUTH_GOOGLE_SECRET`. Registering the provider with
 * only one of them sends users to Google and back with an `invalid_client`
 * error, so the provider is omitted instead.
 *
 * Kept out of `./googleClientId` on purpose: this module is imported by
 * `convex/auth.ts` and the `authProviders` query, never by `auth.config.ts`,
 * so Convex's auth-config env validation never demands the secret be present.
 */
const secret = process.env["AUTH_GOOGLE_SECRET"]?.trim() || undefined;

export const googleOAuthEnabled: boolean =
  isPlausibleGoogleClientId(googleClientId) && secret !== undefined;
