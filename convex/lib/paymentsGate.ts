declare const process: any;

export const PAYMENTS_OPENING_SOON_MESSAGE = "Payments are opening soon";

/**
 * Convex environment flag for the payments launch. Only the exact string
 * "true" enables new payment entry points; unset or any other value keeps
 * accepting proposals, direct hiring, checkout and payout setup blocked.
 */
export function isPaymentsEnabled(): boolean {
  return process.env.PAYMENTS_ENABLED === "true";
}

export function assertPaymentsEnabled(): void {
  if (!isPaymentsEnabled()) {
    throw new Error(PAYMENTS_OPENING_SOON_MESSAGE);
  }
}
