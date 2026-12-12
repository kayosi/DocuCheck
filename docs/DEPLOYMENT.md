# Deployment

DocuCheck is a Next.js application backed by one Supabase project (Postgres, Auth,
private Storage). Nothing is deployed from this repository automatically.

## 1. Supabase

1. Create a project. Choose a region near your buyers.
2. Apply the migrations in `supabase/migrations` in order (`supabase db push`).
   They are forward-only; never edit one that has been applied.
3. Storage buckets are created by the migrations and are **private**. Do not make any
   bucket public. Confirm in the dashboard.
4. Auth: enable email sign-in, set the site URL and redirect URLs to your domain, require
   email confirmation, and set a strong password policy. Phone sign-in stays off unless
   you have an SMS provider (`PHONE_AUTH_ENABLED`).
5. Create the first administrator by signing up normally, then promoting that account
   in the Supabase SQL editor (runs as the project owner):
   `update public.profiles set role = 'admin' where id = (select id from auth.users where email = 'you@example.com');`
   There is no public admin sign-up. Keep administrators few, and use a strong, unique password.
6. Turn on database backups (see `docs/BACKUP_RECOVERY.md`) **before** taking orders.

## 2. Environment variables

Set these on the host. Names beginning `NEXT_PUBLIC_` are public; everything else
is a secret and must never be committed or exposed to the browser.

| Variable | Needed | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_APP_URL` | yes | Public address, used in links and emails |
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | yes | Browser-safe Supabase settings |
| `SUPABASE_SECRET_KEY` | yes | Server key for jobs and uploads. Server only |
| `AUTH_COOKIE_SECRET` | yes | Signs session helpers; 32+ random characters |
| `CRON_SECRET` | yes | Bearer token the scheduler sends to `/api/jobs/run` |
| `BINANCE_PAY_VERIFICATION`, `BINANCE_API_*` | for automatic payment checks | Leave `manual` until the adapter is verified against your account |
| `EMAIL_PROVIDER`, `RESEND_API_KEY`, `EMAIL_FROM` | for buyer email | `none` disables email |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_BOT_USERNAME` | for Telegram | Checker and administrator notices |
| `ANTHROPIC_API_KEY`, `OPENAI_API_KEY` | for AI services | Key of the provider each service uses. See `docs/SUBSCRIPTIONS.md` |
| `DOCUMENT_RETENTION_DAYS` | optional | Days finished-order files are kept; default 90, `0` keeps forever, minimum 7 |
| `SITE_OPERATOR_NAME`, `SUPPORT_EMAIL` | yes | Named on the legal pages |
| `LOG_LEVEL` | optional | `info` by default |

## 3. Host

Any Node host that runs `next start` works (Vercel, a container, a VM). Build with
`npm ci && npm run build`. Serve only over HTTPS; the app sends HSTS and a content
security policy (`next.config.ts`).

**Firebase.** See `docs/HOSTING-FIREBASE.md`. Part A hosts this app on Firebase App Hosting with the
scheduler on Cloud Scheduler while the data is still in Supabase.

**Render.** `render.yaml` in the project root is a blueprint for a web service and the
one-minute scheduler cron job. In Render choose New, Blueprint, and select the repository.
Fill in every variable marked "sync: false" (the Supabase keys, `APP_URL` for the cron job,
and any provider keys), then deploy. The web service is on the `starter` plan because a
free instance goes to sleep when idle, and a sleeping site cannot run orders overnight.
The cron job reads `CRON_SECRET` from the web service so the two always match. Cron exit
status 22 means the site answered with an error (usually a wrong or missing secret, or a
sleeping or failing web service), so read the web service's logs first.

Render's cron schedule is checked about once a minute but is not guaranteed. Add an
external uptime monitor (for example UptimeRobot) on the site's home page so you are told
when it is down, and check **System health**, which shows each job's last run and turns red
when the scheduler stops. There is no separate health endpoint.

**Keeping the repository tidy.** `npm run files:check` lists files that git tracks but the
project no longer uses (stale copies left from earlier phases) and files it expects but
cannot find, using `docs/FILE_MANIFEST.txt`. After adding or removing files run
`npm run files:update` and commit the manifest.

## 4. The scheduler (required)

Orders stop progressing without it. See `docs/AUTOMATION.md`. After deploying, call
`/api/jobs/run` with the bearer token and confirm **System health** shows every job
as healthy.

## 5. Webhooks

Telegram: `setWebhook` to `https://YOUR-SITE/api/telegram/webhook` with
`secret_token` equal to `TELEGRAM_WEBHOOK_SECRET` (see `docs/AUTOMATION.md`).

## 6. Launch checklist

See `docs/PRODUCTION_READINESS.md`. Do not take real money until every item under
"Blocks launch" is closed.
