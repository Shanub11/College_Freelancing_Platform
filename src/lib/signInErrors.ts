/**
 * Turns a failed Convex Auth password sign-in/sign-up into copy the person can
 * act on.
 *
 * Convex Auth deliberately separates the two common failures on the server:
 *
 *   - `InvalidAccountId` — no account exists for that email on *this*
 *     deployment (for example, the account was created against a local dev
 *     backend, or the person is on a fresh production database).
 *   - `InvalidSecret` — the email exists, but the password is wrong.
 *
 * The sign-in form used to collapse both into "Could not sign in. Check your
 * details or create an account.", which leaves a new user with no idea that
 * they simply do not have an account here yet. These strings come straight
 * from `@convex-dev/auth` (`retrieveAccountWithCredentials`) and may arrive
 * wrapped in a Convex error prefix, so matching is a substring test.
 */

export type SignInFailure = {
  email?: string;
  password?: string;
  formError: string;
};

export type SignInFlow = "signIn" | "signUp";

/** Password-policy rejections come from `validatePasswordStrength`. */
function looksLikePasswordPolicy(message: string): boolean {
  return (
    message.includes("Must be at least") ||
    message.includes("Must be at most") ||
    message.includes("Must include at least") ||
    message.includes("too common")
  );
}

export function describeSignInFailure(
  rawMessage: string | undefined | null,
  flow: SignInFlow
): SignInFailure {
  const message = String(rawMessage ?? "");

  if (message.includes("InvalidAccountId")) {
    return {
      email: "No account uses that email here. Create one below.",
      formError: "",
    };
  }

  if (message.includes("InvalidSecret") || message.includes("Invalid password")) {
    return {
      password: "Incorrect password. Try again, or reset it below.",
      formError: "",
    };
  }

  if (message.includes("TooManyFailedAttempts")) {
    return {
      formError: "Too many failed attempts. Wait a minute, then try again.",
    };
  }

  if (message.includes("already exists")) {
    return {
      email: "An account with this email already exists. Sign in instead.",
      formError: "",
    };
  }

  if (flow === "signUp" && looksLikePasswordPolicy(message)) {
    return { password: message.trim(), formError: "" };
  }

  if (message.includes("Could not verify")) {
    return { formError: "That email and password did not match an account." };
  }

  return {
    formError:
      flow === "signIn"
        ? "Could not sign in. Check your details or create an account."
        : "Could not create the account. Check your details and try again.",
  };
}
