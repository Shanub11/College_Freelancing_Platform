/**
 * The notification query returns at most the newest 50 rows. When all 50 are
 * unread there may be older unread rows too, so show "50+" instead of a number.
 */
export function notificationBadgeLabel(unreadCount: number): string {
  if (unreadCount >= 50) return "50+";
  if (unreadCount > 9) return "9+";
  return String(unreadCount);
}
