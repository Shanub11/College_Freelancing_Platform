"use client";
import { useAuthActions } from "@convex-dev/auth/react";
import { useConvexAuth } from "convex/react";
import { LogOut } from "lucide-react";

type SignOutButtonProps = {
  /** "menu" sits inside the account dropdown; "button" is for a page header. */
  variant?: "menu" | "button";
};

export function SignOutButton({ variant = "menu" }: SignOutButtonProps) {
  const { isAuthenticated } = useConvexAuth();
  const { signOut } = useAuthActions();

  if (!isAuthenticated) {
    return null;
  }

  return (
    <button
      type="button"
      onClick={() => void signOut()}
      className={variant === "button" ? "btn-secondary btn-sm" : "menu-item-danger"}
    >
      <LogOut className="h-4 w-4" strokeWidth={1.75} aria-hidden="true" />
      Sign out
    </button>
  );
}
