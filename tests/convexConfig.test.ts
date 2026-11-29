import { describe, expect, it } from "vitest";
import { PRODUCTION_CONVEX_URL, resolveConvexUrl } from "../src/lib/convexConfig";

describe("convex url resolution", () => {
  it("forces production builds onto the production deployment", () => {
    expect(
      resolveConvexUrl({
        isProductionBuild: true,
        // Even a stale/incorrect env value must not win.
        configuredUrl: "https://astute-blackbird-778.convex.cloud",
      })
    ).toBe(PRODUCTION_CONVEX_URL);
  });

  it("uses the configured url for local development", () => {
    expect(
      resolveConvexUrl({
        isProductionBuild: false,
        configuredUrl: "https://astute-blackbird-778.convex.cloud",
      })
    ).toBe("https://astute-blackbird-778.convex.cloud");
  });

  it("trims whitespace around the development url", () => {
    expect(
      resolveConvexUrl({
        isProductionBuild: false,
        configuredUrl: "  https://dev-deployment.convex.cloud  ",
      })
    ).toBe("https://dev-deployment.convex.cloud");
  });

  it("fails fast when a development build has no url", () => {
    expect(() =>
      resolveConvexUrl({ isProductionBuild: false, configuredUrl: undefined })
    ).toThrow(/VITE_CONVEX_URL is not set/);
  });
});
