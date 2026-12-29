import { describe, expect, it } from "vitest";
import { PRODUCTION_CONVEX_URL, resolveConvexUrl } from "../src/lib/convexConfig";

const DEV_CONVEX_URL = "https://astute-blackbird-778.convex.cloud";

describe("convex url resolution", () => {
  it("forces production builds onto the production deployment", () => {
    expect(
      resolveConvexUrl({
        isProductionBuild: true,
        vercelEnv: "production",
        // Even a stale/incorrect env value must not win.
        configuredUrl: DEV_CONVEX_URL,
      })
    ).toBe(PRODUCTION_CONVEX_URL);
  });

  it("forces production builds with no Vercel env onto the production deployment", () => {
    expect(
      resolveConvexUrl({
        isProductionBuild: true,
        configuredUrl: DEV_CONVEX_URL,
      })
    ).toBe(PRODUCTION_CONVEX_URL);
  });

  it("uses VITE_CONVEX_URL for a Vercel preview build", () => {
    expect(
      resolveConvexUrl({
        isProductionBuild: true,
        vercelEnv: "preview",
        configuredUrl: DEV_CONVEX_URL,
      })
    ).toBe(DEV_CONVEX_URL);
  });

  it("fails a Vercel preview build when VITE_CONVEX_URL is missing", () => {
    expect(() =>
      resolveConvexUrl({
        isProductionBuild: true,
        vercelEnv: "preview",
        configuredUrl: undefined,
      })
    ).toThrow(/VITE_CONVEX_URL is not set for this Vercel preview build/);
    expect(() =>
      resolveConvexUrl({
        isProductionBuild: true,
        vercelEnv: "preview",
        configuredUrl: "   ",
      })
    ).toThrow(/VITE_CONVEX_URL is not set for this Vercel preview build/);
  });

  it("fails a Vercel preview build when VITE_CONVEX_URL is the production deployment", () => {
    expect(() =>
      resolveConvexUrl({
        isProductionBuild: true,
        vercelEnv: "preview",
        configuredUrl: PRODUCTION_CONVEX_URL,
      })
    ).toThrow(/must not point at the production Convex deployment/);
  });

  it("uses the configured url for local development", () => {
    expect(
      resolveConvexUrl({
        isProductionBuild: false,
        configuredUrl: DEV_CONVEX_URL,
      })
    ).toBe(DEV_CONVEX_URL);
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
