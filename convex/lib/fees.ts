/**
 * Platform fee — the single source of truth.
 *
 * Historically 0.10 / * 0.9 was duplicated in projects.ts, proposals.ts and
 * email.ts, which meant emails could disagree with the ledger. Every place
 * that computes a fee or a payout must import from here.
 */
export const PLATFORM_FEE_RATE = 0.1;

/** Fee charged to the freelancer, rounded to the nearest rupee. */
export function computePlatformFee(price: number): number {
  return Math.round(price * PLATFORM_FEE_RATE);
}

/** What the freelancer receives after the platform fee. */
export function computeFreelancerPayout(price: number): number {
  return price - computePlatformFee(price);
}
