# CollegeGig

India's student-verified freelance marketplace. Clients post projects or hire from published
gigs; verified college students deliver the work. Payments are held in escrow through Razorpay
Route and released on approval.

- **Frontend:** React 19 + Vite + Tailwind (`src/`)
- **Backend:** Convex (database, queries/mutations/actions, auth, file storage) (`convex/`)
- **Auth:** `@convex-dev/auth` — email+password and Google
- **Payments:** Razorpay orders + Route transfers, webhook-driven escrow
- **Email:** Brevo transactional email
- **Observability:** Sentry (frontend + Convex actions), PostHog (product analytics)

## Local development

```bash
npm install
cp .env.example .env.local     # fill in VITE_CONVEX_URL and VITE_RAZORPAY_KEY_ID
npx convex dev                 # in one terminal — creates/attaches your Convex deployment
npm run dev                    # in another — Vite on http://localhost:5173
```

`npm run dev` runs `vite` and `convex dev` together. The first `convex dev` run creates the
deployment and writes `CONVEX_DEPLOYMENT` into `.env.local`.

### Scripts

| Script | What it does |
| --- | --- |
| `npm run dev` | Vite + `convex dev` (hot reload both sides) |
| `npm run typecheck` | Typechecks `convex/` and the frontend. Safe for CI. |
| `npm run test` | Vitest unit tests (`tests/`) |
| `npm run build` | Production frontend build |
| `npm run check` | typecheck + test + build |
| `npm run deploy:backend` | `convex deploy` — pushes functions + schema |

## Environment variables

See [`.env.example`](./.env.example). Two scopes:

- **Frontend** (`VITE_*`): `.env.local` locally, or your host's build variables.
  Only `VITE_CONVEX_URL` is mandatory; `VITE_RAZORPAY_KEY_ID` is required for checkout.
- **Convex deployment**: `BREVO_API_KEY`, `BREVO_FROM_EMAIL`, `BREVO_FROM_NAME`,
  `MESSAGE_ENCRYPTION_KEY`, `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`,
  `RAZORPAY_WEBHOOK_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`,
  `SENTRY_DSN`, `APP_URL`, `ADMIN_EMAILS`.

`MESSAGE_ENCRYPTION_KEY` must be a 64-character hex string. Chat sends fail loudly without it.

## Encrypting existing chat history

Chat messages and the conversation-list preview are stored AES-256-GCM encrypted by
`convex/lib/messageCipher.ts` (`enc:<iv>:<auth tag>:<ciphertext>`). Message rows written before
the send path encrypted them are still plaintext, so run the internal backfill once on each
deployment that has chat history. It is idempotent: rows that are already ciphertext are
skipped byte-for-byte, each row is encrypted and flagged in a single patch, and a failed batch
(for example a missing `MESSAGE_ENCRYPTION_KEY`) rolls back instead of leaving a row half
written. Re-running it is safe at any time.

```bash
# 1. Message text. Repeat, passing the previous call's continueCursor,
#    until it returns "isDone": true.
npx convex run chatBackfill:encryptExistingMessages --prod
npx convex run chatBackfill:encryptExistingMessages '{"cursor":"<continueCursor>"}' --prod

# 2. Conversation-list previews (same repeat-until-done behaviour).
npx convex run chatBackfill:encryptConversationPreviews --prod
```

Drop `--prod` to run against the dev deployment. Each call reads at most `limit` documents
(default 100, maximum 500), so a large table is converted over several runs. Both functions
are `internalMutation`s — reachable from the Convex CLI and dashboard only, never from the app
or a public route. Keep `MESSAGE_ENCRYPTION_KEY` stable: rotating it without re-encrypting
existing rows makes those messages undecryptable.

## Transactional email (Brevo)

All mail — signup/verification OTP, password reset, email change, order and payment
notifications — is sent through Brevo's transactional API. The sender is defined once in
`convex/lib/brevo.ts` and re-used by `convex/email.ts`, `convex/verification.ts` and
`convex/password.ts`:

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `BREVO_API_KEY` | yes | — | API v3 key. Without it every send fails. |
| `BREVO_FROM_EMAIL` | no | `notifications@collegegig.in` | From address. **Must be a validated sender, or on an authenticated domain, in Brevo.** |
| `BREVO_FROM_NAME` | no | `CollegeGig` | From display name. |

Set them on the deployment (not just `.env.local`), for dev and for production:

```bash
npx convex env set BREVO_API_KEY "$(grep -m1 '^BREVO_API_KEY=' .env.local | cut -d= -f2-)"
npx convex env set BREVO_FROM_EMAIL notifications@collegegig.in --prod
npx convex env set BREVO_FROM_NAME CollegeGig --prod
```

### The sender must be validated first

Brevo validates the From address on every request. If the address is not validated and its
domain is not authenticated, Brevo **accepts the API call (HTTP 201) and then discards the
message**. A 2xx from the send path proves nothing. Observed failure:

```
Sending has been rejected because the sender you used verify@collegegig.in is not valid.
Validate your sender or authenticate your domain
```

### DNS setup for `collegegig.in`

1. Brevo → **Senders, Domains & Dedicated IPs → Domains → Add a domain** → `collegegig.in`.
2. Add the DNS records Brevo displays at your DNS host: the `brevo-code` TXT record, the DKIM
   record(s), and a DMARC TXT record. If the domain already has an SPF TXT record, edit it to
   include Brevo instead of adding a second SPF record.
3. Click **Verify** in Brevo. Propagation is usually minutes but can take up to 48 hours.
4. Brevo → **Senders → Add a sender** → `notifications@collegegig.in` (and any other From
   address you use) and confirm the verification email Brevo sends to that mailbox.

Until the domain is authenticated, Brevo's free plan also rewrites the visible From to
`<name>@<id>.brevosend.com`, which hurts deliverability.

### Confirm delivery, not just acceptance

After changing sender settings, send one real message (Settings → **Send verification code**,
which triggers the OTP path) and check Brevo → **Transactional → Logs** for that message:

- `requests` / `sent` only, or `error` with a reason — **not delivered**; read the reason and fix
  the sender/domain.
- **`delivered`** — Brevo handed the message to the recipient's mail server. Also confirm the
  message in the actual inbox, and that the OTP or reset code it contains is accepted by the app.

## Deploying to production

1. **Backend**
   ```bash
   npx convex deploy
   ```
   Then in Convex Dashboard → Settings → Environment Variables set every backend variable above.
2. **Google OAuth** — create a Web application credential in Google Cloud Console and add
   `https://<deployment>.convex.site/api/auth/callback/google` as an authorised redirect URI.
   Fill `AUTH_GOOGLE_ID` with the client ID and `AUTH_GOOGLE_SECRET` with the secret.
   `AUTH_GOOGLE_CLIENT_ID` is a legacy alias: it is read only when `AUTH_GOOGLE_ID` is
   empty, and if both are set to different values `AUTH_GOOGLE_ID` wins and a warning is
   logged — unset the legacy one so the two cannot disagree.
3. **Razorpay** — create the webhook pointing at `https://<deployment>.convex.site/razorpay`
   with the events `payment.captured`, `payment.failed`, `transfer.processed`, `refund.processed`.
   Put the webhook secret in `RAZORPAY_WEBHOOK_SECRET`.
4. **Admin bootstrap** — set `ADMIN_EMAILS` to the founder/ops email addresses. Signing in with
   one of those emails grants admin access (`profiles.checkIsAdmin`). You can also set
   `isAdmin: true` on a profile row by hand.
5. **Frontend** — deploy to Vercel with `VITE_CONVEX_URL`, `VITE_RAZORPAY_KEY_ID`,
   `VITE_SENTRY_DSN`, `VITE_POSTHOG_KEY`. `vercel.json` already provides the SPA rewrite,
   CSP and security headers.
6. **Legacy data** — `projectRequests.budget` still accepts the legacy `{min,max}` object so
   rows written before the single-number form keep rendering. New writes are numbers; the
   field can be tightened to a plain number once no legacy rows remain.

## Feature map

| Area | Where |
| --- | --- |
| Auth (password, Google, reset link) | `convex/auth.ts`, `convex/password.ts`, `convex/lib/resetToken*.ts`, `src/SignInForm.tsx`, `src/components/ForgotPassword.tsx`, `src/components/ResetPassword.tsx` |
| Account settings (email, password, delete, data export) | `convex/accounts.ts`, `convex/dataExport.ts`, `src/components/AccountSettings.tsx` |
| Profiles, verification, payouts | `convex/profiles.ts`, `convex/verification.ts`, `src/components/ConnectRazorpay.tsx` |
| Gigs / projects / proposals / orders | `convex/gigs.ts`, `convex/projectRequests.ts`, `convex/projects.ts`, `convex/proposals.ts` |
| Payments & escrow | `convex/payments.ts`, `convex/paymentActions.ts`, `convex/razorpay.ts` |
| Disputes | `convex/disputes.ts`, `src/components/OrderActionButtons.tsx` |
| Admin | `src/components/AdminDashboard.tsx`, `src/pages/admin/*`, `convex/adminOps.ts` |
| Chat (AES-GCM encrypted) | `convex/chat.ts`, `convex/lib/messageCipher.ts` (send/read), `convex/lib/encryption.ts` (data export), `src/components/Chat.tsx` |
| Progression (XP/badges) | `convex/progression.ts` |
| Legal | `/terms`, `/privacy`, `/refunds` |

## Platform fee

The 10% fee is defined exactly once, in `convex/lib/fees.ts` (`computePlatformFee` /
`computeFreelancerPayout`). Never hardcode `0.1` or `* 0.9` anywhere else — emails and the
ledger must agree.

## Testing

`npm run test` runs the Vitest suites in `tests/`: fee math, password policy, rate-limit
windows, chat-message encryption at rest (the stored row is ciphertext, readers get
plaintext), Razorpay webhook idempotency (via `convex-test`, no deployment needed) and a
guard that every notification `link` resolves to a real route or dashboard tab.
CI (`.github/workflows/ci.yml`) runs typecheck, tests and a frontend build on every push and
pull request — it never deploys functions.

## Payment webhook behaviour

`razorpayWebhookEvents` makes webhook handling idempotent. The event is claimed before
processing; if processing then throws, the handler releases the claim before returning 500 so
Razorpay's retry is reprocessed instead of being skipped as a duplicate. If a claim cannot be
released, the log line `[Webhook] Failed to release event claim` includes the event id for
manual reconciliation against the Razorpay dashboard.
