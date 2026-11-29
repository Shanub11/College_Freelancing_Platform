"use client";
import { useAuthActions } from "@convex-dev/auth/react";
import { useConvexAuth } from "convex/react";

export function SignOutButton() {
  const { isAuthenticated } = useConvexAuth();
  const { signOut } = useAuthActions();

  if (!isAuthenticated) {
    return null;
  }

  return (
    <button
      className="bg-ink-700 text-white px-6 py-2 rounded-lg font-semibold hover:bg-ink-900 transition-colors"
      onClick={() => void signOut()}
    >
      Sign out
    </button>
  );
}
