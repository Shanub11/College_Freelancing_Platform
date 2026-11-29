import { describe, expect, it } from "vitest";
import {
  PASSWORD_MIN_LENGTH,
  getPasswordProblems,
  getPasswordScore,
  isStrongPassword,
  validatePasswordStrength,
} from "../convex/lib/passwordPolicy";

describe("password policy", () => {
  it("rejects short passwords", () => {
    const problems = getPasswordProblems("Ab1!xyz");
    expect(problems.join(" ")).toContain(`${PASSWORD_MIN_LENGTH}`);
    expect(isStrongPassword("Ab1!xyz")).toBe(false);
  });

  it("rejects passwords made of too few character classes", () => {
    expect(isStrongPassword("alllowercase")).toBe(false);
    expect(isStrongPassword("1234567890")).toBe(false);
  });

  it("rejects common passwords even when long enough", () => {
    expect(isStrongPassword("password123")).toBe(false);
    expect(getPasswordProblems("password123").join(" ")).toMatch(/too common/i);
  });

  it("accepts a strong password", () => {
    expect(isStrongPassword("C0llegeGig!2026")).toBe(true);
    expect(getPasswordProblems("C0llegeGig!2026")).toEqual([]);
  });

  it("validatePasswordStrength throws with all problems listed", () => {
    expect(() => validatePasswordStrength("abc")).toThrow(/at least/i);
    expect(() => validatePasswordStrength("C0llegeGig!2026")).not.toThrow();
  });

  it("scores passwords from 0 to 4", () => {
    expect(getPasswordScore("")).toBe(0);
    expect(getPasswordScore("C0llegeGig!2026")).toBe(4);
    expect(getPasswordScore("Abcdefghij")).toBeLessThan(4);
  });
});
