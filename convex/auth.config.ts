// Google ID tokens are only accepted when their `aud` matches the client ID the
// provider was configured with. Resolution lives in `./lib/googleClientId` so
// this audience list and `convex/auth.ts` can never disagree; see that module
// for the precedence (`AUTH_GOOGLE_ID`, then the legacy
// `AUTH_GOOGLE_CLIENT_ID`). With neither set the Google audience is omitted,
// exactly as before.
import { googleClientId } from "./lib/googleClientId";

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
