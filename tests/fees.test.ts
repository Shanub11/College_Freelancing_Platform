import { describe, expect, it } from "vitest";
import {
  PLATFORM_FEE_RATE,
  computeFreelancerPayout,
  computePlatformFee,
} from "../convex/lib/fees";

describe("platform fees", () => {
  it("charges 10% and rounds to the nearest rupee", () => {
    expect(PLATFORM_FEE_RATE).toBe(0.1);
    expect(computePlatformFee(1000)).toBe(100);
    expect(computePlatformFee(999)).toBe(100); // 99.9 rounds up
    expect(computePlatformFee(5000)).toBe(500);
  });

  it("freelancer payout plus fee always equals the order price", () => {
    for (const price of [50, 499, 1000, 12345, 250000]) {
      const fee = computePlatformFee(price);
      const payout = computeFreelancerPayout(price);
      expect(fee + payout).toBe(price);
      expect(payout).toBeLessThan(price);
    }
  });

  it("never returns a negative fee for tiny prices", () => {
    expect(computePlatformFee(0)).toBe(0);
    expect(computeFreelancerPayout(0)).toBe(0);
    expect(computePlatformFee(4)).toBe(0);
  });
});
