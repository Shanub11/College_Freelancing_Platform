import { describe, expect, it } from "vitest";
import { friendlyResetError } from "../src/lib/resetErrors";

describe("password reset error copy", () => {
  it("explains an expired link", () => {
    expect(friendlyResetError("This reset link has expired. Request a new one.")).toBe(
      "This reset link has expired. Request a new one."
    );
  });

  it("explains a reused link", () => {
    expect(
      friendlyResetError("This reset link has already been used. Request a new one.")
    ).toBe("This reset link has already been used. Request a new one.");
  });

  it("explains an invalid link", () => {
    expect(friendlyResetError("This reset link is invalid or has already been used.")).toBe(
      "This reset link is not valid. Request a new one."
    );
  });

  it("handles a Convex-wrapped error string", () => {
    expect(
      friendlyResetError(
        "[CONVEX A(password:resetPassword)] Server Error: This reset link has expired."
      )
    ).toContain("expired");
  });

  it("explains Google-only accounts", () => {
    expect(friendlyResetError("This account signs in with Google.")).toContain("Google");
  });

  it("falls back to a generic message", () => {
    expect(friendlyResetError("Could not find public function")).toBe(
      "We could not reset your password. Request a new link and try again."
    );
  });
});
