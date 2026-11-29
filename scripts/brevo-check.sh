#!/usr/bin/env bash
# Sends one test email through the app's Brevo path and reports the delivery
# status Brevo recorded for that exact message.
#
#   scripts/brevo-check.sh you@example.com [waitSeconds]
#
# Exit codes: 0 = delivered, 1 = accepted but not delivered (or send failed),
# 2 = usage error. Uses the Convex deployment selected by `npx convex`, so run
# it from the repo root with the same environment the app uses.

set -uo pipefail

TO="${1:-}"
WAIT="${2:-40}"

if [[ -z "$TO" ]]; then
  echo "usage: $0 <recipient@example.com> [waitSeconds]" >&2
  exit 2
fi

if ! OUT=$(npx convex run ops:sendTestEmail "{\"to\":\"$TO\",\"waitSeconds\":$WAIT}" 2>&1); then
  printf '%s\n' "$OUT"
  echo "brevo-check: could not run ops:sendTestEmail (is the Convex deployment reachable?)" >&2
  exit 1
fi

printf '%s\n' "$OUT"

if ! grep -q 'status=delivered' <<<"$OUT"; then
  echo "brevo-check: Brevo did NOT record a delivery for this message — see the status line above." >&2
  echo "brevo-check: if status=error, the reason names the problem (usually an unvalidated sender)." >&2
  exit 1
fi

echo "brevo-check: delivery confirmed by Brevo."
