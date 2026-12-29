import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";
import { resolveConvexUrl } from "./src/lib/convexConfig";

// https://vite.dev/config/
export default defineConfig(({ command }) => {
  // Vercel preview builds must not talk to the production Convex database.
  // Validate here so a bad preview configuration fails the build instead of
  // shipping a broken bundle.
  if (command === "build" && process.env.VERCEL_ENV === "preview") {
    resolveConvexUrl({
      isProductionBuild: true,
      vercelEnv: process.env.VERCEL_ENV,
      configuredUrl: process.env.VITE_CONVEX_URL,
    });
  }

  return {
    define: {
      __VERCEL_ENV__: JSON.stringify(process.env.VERCEL_ENV ?? ""),
    },
    plugins: [
      react(),
    ].filter(Boolean),
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "./src"),
      },
    },
    test: {
      // Chat writes are encrypted, and Convex functions read the key from the
      // environment; this keeps every suite independent of a local .env file.
      setupFiles: ["./tests/setupEnv.ts"],
    },
    // This is to prevent the CSP error from happening in development.
    build: {
      sourcemap: false,
      // Split the vendor code so app changes do not invalidate the React, Convex
      // and monitoring chunks in the browser cache.
      rollupOptions: {
        output: {
          manualChunks: {
            react: ["react", "react-dom", "react-router", "react-router-dom"],
            convex: ["convex", "convex/react", "@convex-dev/auth/react"],
            monitoring: ["@sentry/react", "posthog-js"],
          },
        },
      },
    },
  };
});
