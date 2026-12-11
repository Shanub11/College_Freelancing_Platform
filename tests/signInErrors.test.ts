import { describe, expect, it } from "vitest";
import { describeSignInFailure } from "../src/lib/signInErrors";

describe("sign-in error copy", () => {
  it("tells the person to create an account when none exists for that email", () => {
    const failure = describeSignInFailure("Uncaught Error: InvalidAccountId", "signIn");

    expect(failure.email).toContain("No account uses that email here");
    expect(failure.password).toBeUndefined();
    expect(failure.formError).toBe("");
  });

  it("points a wrong password at the reset link", () => {
    const failure = describeSignInFailure("InvalidSecret", "signIn");

    expect(failure.password).toContain("Incorrect password");
    expect(failure.email).toBeUndefined();
  });

  it("explains rate limiting instead of blaming the password", () => {
    expect(describeSignInFailure("TooManyFailedAttempts", "signIn").formError).toContain(
      "Too many failed attempts"
    );
  });

  it("sends an existing email back to sign-in", () => {
    const failure = describeSignInFailure(
      "Uncaught Error: Account someone@example.com already exists",
      "signUp"
    );

    expect(failure.email).toContain("already exists");
  });

  it("shows the password policy problems on sign-up", () => {
    const failure = describeSignInFailure(
      "Must be at least 10 characters long. Must include at least 3 of: lowercase letters, uppercase letters, numbers, special characters.",
      "signUp"
    );

    expect(failure.password).toContain("at least 10 characters");
  });

  it("does not treat a policy rejection on sign-in as a policy problem", () => {
    const failure = describeSignInFailure("Invalid password", "signIn");

    expect(failure.password).toContain("Incorrect password");
  });

  it("keeps a Convex request-id wrapper parseable", () => {
    const failure = describeSignInFailure(
      "[Request ID: 558009447a5c0de3] Server Error\nUncaught Error: InvalidAccountId",
      "signIn"
    );

    expect(failure.email).toContain("No account uses that email here");
  });

  it("falls back to a flow-specific message", () => {
    expect(describeSignInFailure("Something exploded", "signIn").formError).toBe(
      "Could not sign in. Check your details or create an account."
    );
    expect(describeSignInFailure(undefined, "signUp").formError).toBe(
      "Could not create the account. Check your details and try again."
    );
  });
});
