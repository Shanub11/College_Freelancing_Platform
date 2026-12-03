// Google ID tokens are only accepted when their `aud` matches the client ID
// the provider was configured with. @auth/core derives that from
// `AUTH_GOOGLE_ID` (it builds `AUTH_${ID}_ID` from the provider id), while this
// project's older deployments stored the same value as
// `AUTH_GOOGLE_CLIENT_ID`. Prefer the standard name and fall back to the legacy
// one so either variable alone configures the provider; with neither set the
// Google audience is simply omitted, exactly as before.
const googleClientId =
  process.env["AUTH_GOOGLE_ID"]?.trim() ||
  process.env["AUTH_GOOGLE_CLIENT_ID"]?.trim() ||
  undefined;

const providers: any[] = [
  // Internal Convex auth (used by Password provider)
  {
    domain: process.env.CONVEX_SITE_URL,
    applicationID: "convex",
  },
];

if (googleClientId) {
  providers.push({
    domain: "https://accounts.google.com",
    applicationID: googleClientId,
  });
}

export default {
  providers,
};
