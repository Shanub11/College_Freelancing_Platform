/**
 * Password policy — shared by the Convex backend and the React frontend.
 *
 * This module is intentionally dependency-free so it can be imported both by
 * Convex functions and by Vite components.
 */

export const PASSWORD_MIN_LENGTH = 10;
export const PASSWORD_MAX_LENGTH = 128;

/** A short blocklist of passwords that show up in every credential dump. */
const COMMON_PASSWORDS = new Set([
  "password",
  "password1",
  "password123",
  "12345678",
  "123456789",
  "1234567890",
  "qwertyuiop",
  "qwerty123",
  "iloveyou",
  "admin123",
  "welcome123",
  "letmein123",
  "collegegig",
  "student123",
  "abc123456",
  "changeme123",
]);

const SPECIAL_CHARACTERS = /[^A-Za-z0-9]/;

/**
 * Returns a list of human-readable problems with the password.
 * An empty array means the password is acceptable.
 */
export function getPasswordProblems(password: string): string[] {
  const problems: string[] = [];

  if (password.length < PASSWORD_MIN_LENGTH) {
    problems.push(`Must be at least ${PASSWORD_MIN_LENGTH} characters long.`);
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    problems.push(`Must be at most ${PASSWORD_MAX_LENGTH} characters long.`);
  }

  const classes = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    SPECIAL_CHARACTERS.test(password),
  ].filter(Boolean).length;

  if (classes < 3) {
    problems.push(
      "Must include at least 3 of: lowercase letters, uppercase letters, numbers, special characters."
    );
  }

  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    problems.push("This password is too common. Choose something unique.");
  }

  return problems;
}

export function isStrongPassword(password: string): boolean {
  return getPasswordProblems(password).length === 0;
}

/**
 * Throws a single Error with every problem listed. Used by the backend as the
 * Password provider's `validatePasswordRequirements`.
 */
export function validatePasswordStrength(password: string): void {
  const problems = getPasswordProblems(password);
  if (problems.length > 0) {
    throw new Error(problems.join(" "));
  }
}

/** Rough 0–4 score for the strength meter in the UI. */
export function getPasswordScore(password: string): number {
  if (!password) return 0;
  let score = 0;
  if (password.length >= PASSWORD_MIN_LENGTH) score++;
  if (password.length >= 14) score++;
  const classes = [
    /[a-z]/.test(password),
    /[A-Z]/.test(password),
    /\d/.test(password),
    SPECIAL_CHARACTERS.test(password),
  ].filter(Boolean).length;
  if (classes >= 3) score++;
  if (classes === 4) score++;
  return Math.min(score, 4);
}
