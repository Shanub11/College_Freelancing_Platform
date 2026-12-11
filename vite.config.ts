import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";
import path from "path";

// https://vite.dev/config/
export default defineConfig(({ mode }) => ({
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
}));
