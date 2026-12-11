/**
 * Timing shared by the order-creation paths and the expiry job.
 *
 * A proposal accepted (or a gig hired) creates an order in `pending_payment`.
 * Until now nothing ever moved such an order off that status, so an abandoned
 * Razorpay checkout blocked the project from ever getting another order and
 * left the proposal stuck at `payment_pending`. Every creation now schedules
 * `projects.expirePendingPaymentOrder` for this long after checkout starts.
 */
export const PENDING_PAYMENT_TIMEOUT_MS = 48 * 60 * 60 * 1000;

export const PENDING_PAYMENT_TIMEOUT_HOURS = PENDING_PAYMENT_TIMEOUT_MS / (60 * 60 * 1000);
