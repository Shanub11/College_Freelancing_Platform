/**
 * Pure rate-limit window helpers.
 *
 * Kept separate from `rateLimiter.ts` (which touches the database) so the
 * window arithmetic can be unit tested without a Convex deployment.
 */

/** True when `timestamp` falls inside the window ending at `now`. */
export function isWithinWindow(
  timestamp: number,
  now: number,
  windowMs: number
): boolean {
  if (windowMs <= 0) return false;
  return timestamp >= now - windowMs && timestamp <= now;
}

/** Current attempts allowed before the next one is rejected. */
export function remainingAttempts(
  used: number,
  maxCount: number
): number {
  return Math.max(0, maxCount - used);
}
