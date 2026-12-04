import { describe, expect, it } from "vitest";
import { isPlausibleGoogleClientId } from "../convex/lib/googleClientId";

/**
 * A placeholder client ID used to be passed straight to Google, which answered
 * with an `invalid_client` page. The shape check keeps the Google button off
 * the sign-in form until a real client ID is configured.
 */
describe("isPlausibleGoogleClientId", () => {
  it("accepts a real Google OAuth client ID", () => {
    expect(
      isPlausibleGoogleClientId(
        "123456789012-abcdefghijklmnopqrstuvwxyz012345.apps.googleusercontent.com"
      )
    ).toBe(true);
  });

  it("rejects the 15-character placeholder seen in production", () => {
    expect(isPlausibleGoogleClientId("placeholder12")).toBe(false);
  });

  it("rejects empty, padded and truncated values", () => {
    expect(isPlausibleGoogleClientId(undefined)).toBe(false);
    expect(isPlausibleGoogleClientId("")).toBe(false);
    expect(isPlausibleGoogleClientId("   ")).toBe(false);
    expect(isPlausibleGoogleClientId("apps.googleusercontent.com")).toBe(false);
    expect(
      isPlausibleGoogleClientId("123456789012-abc.apps.googleusercontent")
    ).toBe(false);
  });

  it("tolerates surrounding whitespace", () => {
    expect(
      isPlausibleGoogleClientId(
        "  123456789012-abc123.apps.googleusercontent.com  "
      )
    ).toBe(true);
  });
});
