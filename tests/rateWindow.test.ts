import { describe, expect, it } from "vitest";
import { isWithinWindow, remainingAttempts } from "../convex/lib/rateWindow";

describe("rate limit window", () => {
  const now = 1_700_000_000_000;
  const hour = 60 * 60 * 1000;

  it("counts timestamps inside the window", () => {
    expect(isWithinWindow(now, now, hour)).toBe(true);
    expect(isWithinWindow(now - hour + 1, now, hour)).toBe(true);
    expect(isWithinWindow(now - hour, now, hour)).toBe(true);
  });

  it("ignores timestamps older than the window", () => {
    expect(isWithinWindow(now - hour - 1, now, hour)).toBe(false);
    expect(isWithinWindow(now - 25 * hour, now, hour)).toBe(false);
  });

  it("rejects future timestamps (clock skew cannot unlock quota)", () => {
    expect(isWithinWindow(now + 5000, now, hour)).toBe(false);
  });

  it("treats a non-positive window as empty", () => {
    expect(isWithinWindow(now, now, 0)).toBe(false);
  });

  it("never reports negative remaining attempts", () => {
    expect(remainingAttempts(0, 5)).toBe(5);
    expect(remainingAttempts(3, 5)).toBe(2);
    expect(remainingAttempts(9, 5)).toBe(0);
  });
});
