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
| `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET` | Live-mode keys. Production currently holds test keys copied from dev, so no real payment can succeed. |
| `RAZORPAY_WEBHOOK_SECRET` | Must match the webhook registered against `https://combative-rooster-745.convex.site/razorpay`. A placeholder silently rejects every webhook. |
| `AUTH_GOOGLE_CLIENT_ID`, `AUTH_GOOGLE_CLIENT_SECRET` | Real OAuth client. The current value is a placeholder and the secret is unset, so Google sign-in fails. Add `https://combative-rooster-745.convex.site/api/auth/callback/google` as an authorised redirect URI. |
| `ADMIN_EMAILS` | Comma-separated founder/ops emails. Without it no admin exists and the admin dashboard is unreachable. |
| `BREVO_FROM_EMAIL`, `BREVO_FROM_NAME` | Sender must be a validated sender or on an authenticated domain in Brevo, or Brevo accepts the send and drops the message. `collegegig.in` still needs its DNS records added in Brevo. |
| `APP_URL` | Absolute base URL used in email links (falls back to `SITE_URL`). Set to the real public origin once a custom domain is live. |
| `SENTRY_DSN` | Server-side error reporting for Convex functions. |
| `MESSAGE_ENCRYPTION_KEY` | Already generated and set on production. Keep it stable: rotating it without re-encrypting existing messages makes old chats unreadable. |

Also confirm `BREVO_API_KEY` is the live key on production (it is set).

## Deploy steps

1. `npx convex deploy` (backend; requires `CONVEX_DEPLOY_KEY` in `.env.local`).
2. Push to `origin/main`; the GitHub → Vercel integration builds and promotes Production.
3. After deploying, check a function responds on production:
   `npx convex run profiles:checkIsAdmin --prod` (returns `false`, not an auth/config error).
4. Open the deployed site and confirm the network calls go to `combative-rooster-745.convex.cloud`.
