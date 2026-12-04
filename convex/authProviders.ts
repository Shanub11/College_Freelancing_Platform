import { v } from "convex/values";
import { query } from "./_generated/server";
import { googleOAuthEnabled } from "./lib/googleOAuth";

/**
 * Which sign-in methods the sign-in form may offer.
 *
 * A method is listed only when the deployment can complete it: an OAuth
 * provider configured with a placeholder client ID, or with no client secret,
 * would bounce users to the provider and back with an error. Email + password
 * is always available.
 */
export const getAuthProviders = query({
  args: {},
  returns: v.object({
    password: v.boolean(),
    google: v.boolean(),
  }),
  handler: async () => ({
    password: true,
    google: googleOAuthEnabled,
  }),
});
