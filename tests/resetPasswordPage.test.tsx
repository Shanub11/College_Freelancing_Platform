// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";

/**
 * The completion page of the password-reset flow. The server-side token rules
 * are covered in `passwordReset*.test.ts`; this suite covers what the *page*
 * does with a token: refuse to submit without one, block weak or mismatched
 * passwords, send exactly the typed password once, and turn a rejected token
 * into copy the user can act on.
 */

const h = vi.hoisted(() => ({
  resetPassword: vi.fn(),
}));

vi.mock("convex/react", () => ({
  useAction: () => h.resetPassword,
}));

vi.mock("../convex/_generated/api", () => ({
  api: { password: { resetPassword: "password:resetPassword" } },
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("react-helmet-async", () => ({
  Helmet: () => null,
}));

import { toast } from "sonner";
import { ResetPassword } from "../src/components/ResetPassword";

const STRONG = "Str0ng!Passw0rd";

function renderPage(url: string) {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/" element={<div>landing-after-reset</div>} />
      </Routes>
    </MemoryRouter>
  );
}

function fillPasswords(password: string, confirmation = password) {
  fireEvent.change(screen.getByLabelText("New password"), { target: { value: password } });
  fireEvent.change(screen.getByLabelText("Confirm new password"), {
    target: { value: confirmation },
  });
}

beforeEach(() => {
  h.resetPassword.mockReset();
  h.resetPassword.mockResolvedValue(null);
  vi.mocked(toast.success).mockClear();
});

afterEach(cleanup);

describe("ResetPassword page", () => {
  it("explains that the link is missing instead of showing a form", () => {
    renderPage("/reset-password");

    expect(screen.getByText("Reset link missing")).toBeTruthy();
    expect(screen.queryByLabelText("New password")).toBeNull();
    expect(screen.getByRole("link", { name: /request a new link/i }).getAttribute("href")).toBe(
      "/forgot-password"
    );
  });

  it("submits a strong password once and sends the user to sign in", async () => {
    renderPage("/reset-password?token=tok_123");
    fillPasswords(STRONG);

    fireEvent.click(screen.getByRole("button", { name: "Set new password" }));

    await waitFor(() =>
      expect(h.resetPassword).toHaveBeenCalledWith({ token: "tok_123", newPassword: STRONG })
    );
    expect(await screen.findByText("landing-after-reset")).toBeTruthy();
    expect(toast.success).toHaveBeenCalledWith(
      "Password updated. Sign in with your new password."
    );
    expect(h.resetPassword).toHaveBeenCalledTimes(1);
  });

  it("trims whitespace around the token from the URL", async () => {
    renderPage("/reset-password?token=%20tok_123%20");
    fillPasswords(STRONG);

    fireEvent.click(screen.getByRole("button", { name: "Set new password" }));

    await waitFor(() =>
      expect(h.resetPassword).toHaveBeenCalledWith({ token: "tok_123", newPassword: STRONG })
    );
  });

  it("blocks submission when the passwords do not match", () => {
    renderPage("/reset-password?token=tok_123");
    fillPasswords(STRONG, "Str0ng!Passw0rX");

    expect(screen.getByText("Passwords do not match.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set new password" })).toHaveProperty(
      "disabled",
      true
    );

    fireEvent.click(screen.getByRole("button", { name: "Set new password" }));
    expect(h.resetPassword).not.toHaveBeenCalled();
  });

  it("blocks a password that breaks the policy and names the problem", () => {
    renderPage("/reset-password?token=tok_123");
    fillPasswords("short");

    expect(screen.getByText(/Must be at least 10 characters long/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Set new password" })).toHaveProperty(
      "disabled",
      true
    );
    expect(h.resetPassword).not.toHaveBeenCalled();
  });

  it("turns an expired token rejection into actionable copy and stays on the form", async () => {
    h.resetPassword.mockRejectedValue(
      new Error("This reset link has expired. Request a new one.")
    );
    renderPage("/reset-password?token=tok_123");
    fillPasswords(STRONG);

    fireEvent.click(screen.getByRole("button", { name: "Set new password" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This reset link has expired. Request a new one.");
    expect(screen.getByLabelText("New password")).toBeTruthy();
    expect(screen.queryByText("landing-after-reset")).toBeNull();
  });

  it("shows a used or unknown link as not valid", async () => {
    h.resetPassword.mockRejectedValue(
      new Error("This reset link is invalid or has already been used.")
    );
    renderPage("/reset-password?token=tok_123");
    fillPasswords(STRONG);

    fireEvent.click(screen.getByRole("button", { name: "Set new password" }));

    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("This reset link is not valid. Request a new one.");
  });
});
