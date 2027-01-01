# Production deploy checklist

What the code already does, and what only the owner can supply.

## How the frontend picks its Convex backend

`src/lib/convexConfig.ts` is the single place that resolves the backend URL:

- **Production builds** (`vite build`, i.e. every Vercel Production deploy) always use
  `PRODUCTION_CONVEX_URL` (`https://combative-rooster-745.convex.cloud`). A stale Vercel
  environment variable cannot override it.
- **Local development** (`npm run dev`) uses `VITE_CONVEX_URL` from `.env.local`, so local work
  stays on the dev deployment (`astute-blackbird-778`).

If the production deployment ever changes, update `PRODUCTION_CONVEX_URL` in that one file.

Vercel's Production `VITE_CONVEX_URL` is no longer read by production builds. Either set it to
`https://combative-rooster-745.convex.cloud` for consistency or delete it — it no longer affects
the shipped bundle either way.

## Owner-only environment variables (not set by code, not invented here)

Set these on the **production** Convex deployment (`npx convex env set NAME VALUE --prod` or the
Convex dashboard). Until they are set, the corresponding feature is broken in production.

| Variable | Why it is required |
| --- | --- |
| `PAYMENTS_ENABLED` | Launch switch for new payments. Only the exact string `true` enables accepting proposals, direct hiring, checkout and payout setup (PAN + bank details). Unset or any other value blocks those paths with "Payments are opening soon". Webhooks, refunds and releases for existing orders stay enabled either way. |
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Live-mode keys. Production currently holds test keys copied from dev, so no real payment can succeed. |
| `RAZORPAY_WEBHOOK_SECRET` | Must match the webhook registered against `https://combative-rooster-745.convex.site/razorpay`. A placeholder silently rejects every webhook. |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | The Google OAuth client ID and secret. Production currently holds a placeholder client ID in **both** `AUTH_GOOGLE_ID` and the legacy `AUTH_GOOGLE_CLIENT_ID`, and no secret, so Google sign-in fails. Until both are real, the app treats Google as unconfigured (`convex/lib/googleOAuth.ts`), does not register the provider, and the sign-in form hides the Google button instead of sending users to Google's `invalid_client` page. Fill `AUTH_GOOGLE_ID` with the client ID and `AUTH_GOOGLE_SECRET` with the secret. Precedence, implemented once in `convex/lib/googleClientId.ts` and used by both the provider and the accepted token audiences: `AUTH_GOOGLE_ID` wins, `AUTH_GOOGLE_CLIENT_ID` is read only when it is empty, and if both are non-empty and differ a warning is logged naming the one to remove — so a leftover placeholder cannot win silently. `AUTH_GOOGLE_CLIENT_SECRET` is not read at all. Add `https://combative-rooster-745.convex.site/api/auth/callback/google` as an authorised redirect URI. |
| `JWT_PRIVATE_KEY`, `JWKS` | Convex Auth signing keys; sessions cannot be issued without them. Generate a matching pair with `npx @convex-dev/auth` — do not hand-write or reuse another deployment's keys. |
| `ADMIN_EMAILS` | Comma-separated founder/ops emails. Without it no admin exists and the admin dashboard is unreachable. |
| `BREVO_FROM_EMAIL`, `BREVO_FROM_NAME` | Sender must be a validated sender or on an authenticated domain in Brevo, or Brevo accepts the send and drops the message. `collegegig.in` still needs its DNS records added in Brevo. |
| `APP_URL` | Absolute base URL used in email links (falls back to `SITE_URL`). Set to the real public origin once a custom domain is live. |
| `SENTRY_DSN` | Server-side error reporting for Convex functions. |
| `MESSAGE_ENCRYPTION_KEY` | Already generated and set on production. Keep it stable: rotating it without re-encrypting existing messages makes old chats unreadable. |

Also confirm `BREVO_API_KEY` is the live key on production (it is set).

## Money paths: escrow state machine

Payments move `pending → funded → releasing → released` (or
`funded → refunding → refunded`). The transition out of `funded` is claimed by a
single Convex mutation, so two completion paths (client click, auto-complete
timer, admin resolve, dispute resolution) cannot both call Razorpay. Duplicate
completion after `released`/`refunded` returns success without moving money.

If Razorpay rejects a transfer or refund, the claim is reverted to `funded` and
the action throws, so it can be retried; operators get an alert either way.

**Manual reconciliation is required when a payment is stuck in `releasing` or
`refunding`.** That state means the provider call may have succeeded but the
row could not be updated (for example a crash between the two). A retry is
deliberately blocked so no second payout can happen. To resolve:

1. Look up the transfer/refund in the Razorpay dashboard by payment id
   (`razorpayPaymentId`) and amount.
2. If the transfer exists, set the payment row to `released` and store its id
   in `razorpayTransferId` (refund: `refunded` + `razorpayRefundId`).
3. If it does not exist, set the row back to `funded`. The normal flow can then
   release or refund it again.

Never set a `releasing`/`refunding` row back to `funded` without confirming in
Razorpay that the transfer/refund does not exist.

## Operations alerting

`email.sendAdminAlert` emails every address in `ADMIN_EMAILS` (falling back to
`support@collegegig.in` when it is unset) for: a new dispute/support ticket, a
failed escrow release or refund, an escrow transfer created but not recorded,
and a failed payout onboarding. Admin queues are otherwise pull-only, so keep
`ADMIN_EMAILS` set on the production deployment.

## Notifications

Every marketplace event writes an in-app row for the person who needs it, and
never for the person who performed the action:

| Event | Row | Recipient |
| --- | --- | --- |
| New chat message | `new_message` (no body text, throttled to one per thread per 15 min) | the other participant |
| Payment funded | `payment_received` | freelancer |
| Escrow released | `funds_released` + payout email, written by `payments.markAsReleased` so every release path (client button, normal completion, auto-complete, dispute/admin) produces one row | freelancer |
| Refund settled | `refund_processed` (amount + order title only) | client |
| Dispute/support ticket opened | `dispute_opened` | counter-party |
| Dispute resolved | `dispute_resolved` + email to both parties | both parties |
| Both reviews submitted | `review_received` describing the review each person received | both parties (never about their own submission) |
| Proposal received / accepted | `new_proposal` / `proposal_accepted` | client / freelancer |

Notifications and emails contain order titles, amounts and event wording only;
chat bodies stay encrypted and KYC fields (PAN, bank numbers, ID documents)
never enter a notification or email body.

## Repo-level launch gates

- `.env.example` is the checked-in, secret-free template: copy it to
  `.env.local` for local work. Convex-side values still go in the Convex
  dashboard for the deployment that needs them.
- `.github/workflows/ci.yml` runs codegen (when `CONVEX_DEPLOY_KEY` is
  configured), both typechecks, `npm test` and `npm run build` on every push to
  `main` and every pull request. Reproduce it locally with the commands in the
  checklist below.

## Account deletion coverage

Deletion anonymizes the profile and removes: sessions and auth accounts,
notifications, XP/badges/skills, rate limits and reset tokens, verification
documents, profile/gig/project/proposal/message attachments, and the user's own
chat messages. Messages sent by the other party are retained (they are that
person's data and may be needed for an open order or dispute), and the
conversation's `lastMessage` preview is cleared. Message text and the preview are
stored AES-256-GCM encrypted; `MESSAGE_ENCRYPTION_KEY` must be identical for
every deployment that reads a conversation. Order deliverables and
payment records are retained as financial/contract history, keyed to the
anonymized identity. Accounts with an in-progress order cannot be deleted.

## Deploy steps

Run the same gates CI runs before deploying:

```
npx convex codegen
npx tsc -p convex --noEmit
npx tsc -p . --noEmit
npm test
npm run build
```

1. `npx convex deploy` (backend; requires `CONVEX_DEPLOY_KEY` in `.env.local`).
2. Push to `origin/main`; the GitHub → Vercel integration builds and promotes Production.
3. After deploying, check a function responds on production:
   `npx convex run profiles:checkIsAdmin --prod` (returns `false`, not an auth/config error).
4. Open the deployed site and confirm the network calls go to `combative-rooster-745.convex.cloud`.
5. Encrypt any chat history that predates the encrypted send path (idempotent; safe to
   re-run, and unnecessary on a deployment with no chat rows yet):

   ```
   npx convex run chatBackfill:encryptExistingMessages --prod
   # repeat with '{"cursor":"<continueCursor>"}' until the output says "isDone": true
   npx convex run chatBackfill:encryptConversationPreviews --prod
   ```

   Both are internal mutations, so the app cannot call them. Each row is encrypted and
   flagged in one patch; a batch that fails (for example because `MESSAGE_ENCRYPTION_KEY`
   is unset) rolls back rather than storing a half-encrypted row. Verify with
   `npx convex run chatBackfill:encryptExistingMessages --prod` once more: it must report
   `"encrypted": 0`.
