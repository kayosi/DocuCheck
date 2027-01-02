# Deployment

Academic Tools Hub is a Next.js application that runs only on Google Firebase: Firestore
(database), Cloud Storage (private files), Firebase Authentication (email and password),
App Hosting (the site) and Cloud Scheduler (the one-minute clock). The full click-by-click
guide is **`docs/FIREBASE_STEP_BY_STEP.md`**. Nothing is deployed from this repository
automatically except through your App Hosting backend.

## 1. Firebase project

Blaze plan; Firestore (production mode), Storage and Email/Password sign-in switched on;
`firebase deploy --only firestore:rules,firestore:indexes,storage`; bucket CORS from
`storage-cors.json`; the App Hosting service account allowed to sign links. There is no public
admin sign-up: create the first administrator with `scripts/firebase-make-admin.mjs`.
Turn on backups (see `docs/BACKUP_RECOVERY.md`) **before** taking orders.

## 2. Environment variables

Set these in `apphosting.yaml` (public values) or Secret Manager (secrets). Never commit
secrets or expose them to the browser.

| Variable | Needed | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | yes | Public address, used in links and emails |
| `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_WEB_API_KEY` | yes | The Firebase project, its Storage bucket and its Web API key |
| `CRON_SECRET` | yes | Bearer token the scheduler sends to `/api/jobs/run` |
| `BINANCE_PAY_VERIFICATION`, `BINANCE_API_*` | for automatic payment checks | Leave `manual` until the adapter is verified against your account |
| `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM` | for buyer email | `none` disables email |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_BOT_USERNAME` | for Telegram | Checker and administrator notices |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | for AI services | Key of the provider each service uses. See `docs/SUBSCRIPTIONS.md` |
| `DOCUMENT_RETENTION_DAYS` | optional | Days finished-order files are kept; default 90, `0` keeps forever, minimum 7 |
| `SITE_OPERATOR_NAME` | yes | Named on the legal pages |
| `LOG_LEVEL` | optional | `info` by default |

## 3. Host

Build: `npm ci && npm run build`; App Hosting does this for you. The site is served over HTTPS
only; it sends HSTS and a content security policy (`next.config.ts`). If sign-in does not stay
signed in behind App Hosting, use the Cloud Run route in the appendix of the step-by-step guide.

Add an external uptime monitor (for example UptimeRobot) on the home page, and check **System
health**, which shows each job's last run and turns red when the scheduler stops.

**Keeping the repository tidy.** `npm run files:check` lists tracked files the project no longer
uses, using `docs/FILE_MANIFEST.txt`. After adding or removing files run `npm run files:update`.

## 4. The scheduler (required)

Orders stop progressing without it. Cloud Scheduler calls `POST /api/jobs/run` every minute with
`Authorization: Bearer CRON_SECRET`. See `docs/AUTOMATION.md`.

## 5. Webhooks

Telegram: `setWebhook` to `https://YOUR-SITE/api/telegram/webhook` with `secret_token` equal
to `TELEGRAM_WEBHOOK_SECRET`.

## 6. Launch checklist

See `docs/PRODUCTION_READINESS.md`. Do not take real money until every item under
"Blocks launch" is closed.
