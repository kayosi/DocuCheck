# Automation and the administrator's control centre

The site keeps processing orders while nobody is logged in. That depends on one
thing outside the web app: **a scheduler that calls `/api/jobs/run` about once a
minute.** Without it nothing moves: no deadlines, reminders, notices or cancellations.
The administrator's overview and **System health** page turn red if it stops.

## The scheduler

`GET` or `POST /api/jobs/run` with `Authorization: Bearer <CRON_SECRET>`. Choose one:

- **Vercel Cron** (Pro plan for per-minute schedules): add `{"crons":[{"path":"/api/jobs/run","schedule":"* * * * *"}]}`
  to `vercel.json` and set `CRON_SECRET`; Vercel sends the bearer header itself.
  Not added to the repository because a per-minute cron fails a Hobby deployment.
- **Supabase `pg_cron` with `pg_net`**: a `net.http_post` to the same URL every minute,
  with the header, run from the database so it does not depend on the web host.
- **An uptime or cron service** (cron-job.org, Better Stack) calling the URL every minute.

Also call it from a second scheduler if you want redundancy: a job already running
is skipped (lease in `job_leases`), so two callers never run a job twice.

The route returns counts only. It answers 502 if any job failed, so the scheduler
can alert you.

## Jobs

| Job | Does | Retried |
| --- | --- | --- |
| `deadlines` | Late uploads reopen the order; no delivery by the buyer's deadline cancels it with full credit; completes orders after the 30-minute window; suspends a checker after three missed deadlines in a day | every run |
| `unpaid_orders` | Cancels orders nobody paid for after the buyer's deadline (nothing owed) | every run |
| `payments` | Confirms submitted payments against the provider's records | every run |
| `pay_later` | Reminder 15 minutes before payment is due; suspends pay later when payment is overdue | every run |
| `new_files` | Tells eligible checkers about new files; warns 30 minutes before an upload deadline | every run |
| `daily_summary` | Sends the administrator the previous day's summary once, after 07:00 EAT | every run |
| `outbox` | Sends queued email and Telegram messages, with retries | every run |
| `ai_chats` | Deletes AI chat messages 24 hours after they were written, empty chats, and frees messages a provider never answered; sends one reminder to buyers whose AI plan ends within three days | every run |
| `housekeeping` | Removes job-run records older than 30 days, and the stored files of uploads that were never turned into an order after 24 hours (the upload is marked rejected and audited) | every run |

Every job is idempotent: messages carry a dedupe key, and state changes check the
state they expect. A failed item is picked up again on the next run. Every run is
written to `job_runs` (counts only, never names or message text) and the last run to
`job_heartbeats`. Three failed runs in a row open a system case, which alerts the
administrator by email and Telegram.

## Pay later

Approved by the administrator, for a buyer who has paid for an earlier order. A first
order must always be paid first. At most five unpaid orders; the sixth is refused by
the database. Payment is due one hour after delivery, with a reminder 15 minutes
before. A late payment suspends pay later; the administrator can also revoke it. The
checker earns the agreed amount when the order completes even if the buyer has not
paid. A payment already submitted and under check does not count as late.

## Notifications

Every notice is shown on the website. Buyers also get email for order, claim,
payment and pay-later notices. Checkers get Telegram for new files, booking, a file
taken by someone else, deadline warnings, missed deadlines, chat messages, claims and
payouts. The administrator gets Telegram and email for serious claims, system faults
and the daily summary. A checker's Telegram message is only ever sent to the chat
that checker linked; an unlinked checker's queued message is cancelled.

**Linking Telegram.** The checker presses *Connect Telegram* on their account page,
gets a one-time code valid 15 minutes, and sends `/start CODE` to the bot. Set the
bot webhook with the same secret you put in `TELEGRAM_WEBHOOK_SECRET`:

`https://api.telegram.org/bot<TOKEN>/setWebhook?url=https://YOUR-SITE/api/telegram/webhook&secret_token=<TELEGRAM_WEBHOOK_SECRET>`

Only private chats can be linked.

## Administrator pages

Orders, Payments (including mismatches), Finance (ledger, credit, refunds, sales and
margin to date), **Pay later**, **Payouts**, Sellers, Pricing, Claims, Chats (from a
claim or order), Scans, **Reports** (sales and margin by day, late jobs, checker
performance), **System health** (jobs, failed runs, message queue, open cases).

## What is not verified

- Resend, Telegram and Binance were exercised only against local stand-ins.
- The Telegram webhook was not run against Telegram itself.
- No scheduler is included; the ten-hour guarantee holds only while one calls the route.
- Files still wait for a manual malware scan; if nobody scans, those orders do not
  progress and are cancelled with credit at the buyer's deadline.
