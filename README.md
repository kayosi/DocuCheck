# Academic Tools Hub

A managed marketplace for document checks: buyers order, approved checkers do the
work, and the administrator controls prices, rates, approvals and money.

**Status: Phase 7 (automation and the administrator control centre).** Accounts, seller
onboarding, pricing, ordering, payments and the ledger, the checkers' work pool,
booking, upload-time recovery, report upload and delivery, the problem window,
order completion with checker earnings, claims and the administrator's claim
workflow, private order chat, and email and Telegram messages are in place, as are pay later, payouts, scheduled automation and the
administrator's control centre ([Automation](docs/AUTOMATION.md)). An automatic
malware scanner, legal pages and backups are not built yet. See also
[Delivery, disputes and chat](docs/DELIVERY.md). Subscriptions to AI services Academic Tools Hub runs
itself, with private chats deleted after 24 hours, are described in
[AI service subscriptions](docs/SUBSCRIPTIONS.md).

> **Do not take real money from customers yet.** Booking starts paused. No malware
> scanner is connected, so every file waits for you to scan it by hand under
> **Scans**. The Resend and Telegram senders have **not been tested against the live
> services**. The Binance integration has **not been tested against the live
> API**: keep it on `manual` until you complete the test in
> [Payments](docs/PAYMENTS.md).

## Stack

Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Supabase
(PostgreSQL, Auth, private Storage), Zod, Vitest.

TypeScript 6 and ESLint 9 are pinned on purpose: the Next.js lint plugins do not
yet support the newer major versions.

## Requirements

- Node.js 22.12 or newer (24 also works)
- A Supabase project
- For database tests only: a local PostgreSQL 15 or newer server

## Setup

### 1. Install

```bash
npm ci
cp .env.example .env.local
```

Fill in `.env.local`. `.env.example` explains every variable.

### 2. Create the database

Use a new Supabase project.

```bash
npx supabase@3.4.0 login
npx supabase@3.4.0 link <project-ref>
npx supabase@3.4.0 db push --dry-run   # review
npx supabase@3.4.0 db push
```

This creates the tables, rules, row level security and three private storage
buckets. No sample data is inserted.

To run Supabase locally instead (needs Docker), use
`npx supabase@3.4.0 start`, then copy the local URL and keys into `.env.local`.

### 3. Configure authentication

Hosted projects are configured in the Supabase dashboard. `supabase/config.jsonc`
lists the intended values.

| Setting | Value |
| --- | --- |
| Site URL | same as `NEXT_PUBLIC_APP_URL` |
| Redirect URLs | `<NEXT_PUBLIC_APP_URL>/auth/confirm` and `<NEXT_PUBLIC_APP_URL>/auth/confirm?next=/reset-password` |
| Confirm email | on |
| Anonymous sign-ins | off |
| Minimum password length | 10, letters and digits |
| Secure password change | on |

Change two email templates so links also work when opened on another device:

```html
<!-- Confirm signup -->
<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email">Confirm your email</a>

<!-- Reset password -->
<a href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery">Choose a new password</a>
```

**Phone sign-in (optional, off by default).** Configure an SMS provider under
Authentication > Providers > Phone, turn phone confirmations on, use six-digit
codes, then set `PHONE_AUTH_ENABLED=true`. This adds phone registration, sign-in
and password reset by text message. Test it with a real number before launch.

Supabase's built-in email sender is heavily rate limited. Configure your own SMTP
provider before real users sign up.

Never add the `private` schema to the exposed API schemas.

### 4. Run

```bash
npm run dev
```

Open http://localhost:3000.

### 5. Create the administrator

Use an email address that will only be used for administration. Register it in the
app, open the confirmation link, then run this in the Supabase SQL editor:

```sql
select private.grant_admin('you@example.com');
```

The application cannot call this function. Turn on multi-factor authentication
for your Supabase account.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run lint` | Lint |
| `npm run typecheck` | Type check |
| `npm test` | Unit tests |
| `npm run test:db` | Database rules and row level security tests |
| `npm run check` | Lint, type check, unit tests and build |

In development, `/dev/design-system` shows every interface component. It returns
404 in production.

### 6. Open seller applications

1. Sign in as the administrator and add at least one check type under
   **Check types**. Applicants propose a rate for each type, so applications stay
   closed until one exists.
2. A person registers, then applies under **Become a checker**. They need an
   account with no orders or credit.
3. Review the application under **Sellers**. Approval turns the account into a
   checker account.
4. Open the checker and approve or set their rates.

### 7. Open ordering

Buyers can order once all of these exist:

1. An available check type (**Check types**).
2. A buyer price for it, per delivery time (**Pricing**).
3. The KES per USDT exchange rate (**Pricing**).
4. At least one payment method: where buyers send money, and how payments to it
   are checked (**Pricing**).

Uploads go from the browser straight to the private `documents` bucket, so the
browser must be able to reach `NEXT_PUBLIC_SUPABASE_URL`. The Supabase project's
global upload limit must be at least 25 MB. The server then reads each file once
to inspect it; allow server functions enough memory and time for that.

No malware scanner is connected. Every document stays **Waiting for security
scan**, which keeps it from checkers, until you
[record your own scan](docs/BOOKING.md#scanning-documents-by-hand). See also
[Architecture](docs/ARCHITECTURE.md#malware-scanning).

### 8. Confirm payments

Open **Payments** to confirm, reject or resolve what buyers send. **Finance**
shows the ledger, buyer credit and cash refunds. To check Binance Pay payments
automatically, and to schedule the checks, follow
[Payments](docs/PAYMENTS.md).

### 9. Open booking (testing only for now)

1. Set `CRON_SECRET` and have a scheduler call `/api/jobs/deadlines` about once a
   minute.
2. Under **Orders**, open each paid order, scan its document yourself and record
   the result.
3. Choose **Open booking**.

Read [Work pool, booking and deadlines](docs/BOOKING.md) and
[Delivery, disputes and chat](docs/DELIVERY.md) first. Schedule
`/api/jobs/notifications` as well as the two other jobs.

### Updating an existing installation

Phase 6 adds the `reports` and `chat` private buckets (created by the migrations),
removes direct reading of reports and claims by buyers and checkers (they now go
through functions), and starts a queue for email and Telegram. Booked jobs keep
their upload time. Set the email and Telegram variables, or the queue only waits.

Run `npx supabase@3.4.0 db push` before deploying new application code. Booking
is paused after the Phase 5 migrations. Documents of orders already placed still
need a scan result. Orders whose deadline has already passed are cancelled with
credit the first time the deadline job (or a work page) runs.

After the Phase 4 migrations, existing payment methods are checked by hand until
you save them again with another choice.

### Database tests

`test:db` creates a temporary database on a **local** PostgreSQL server, applies a
small stand-in for Supabase (`tests/db/supabase-shim.sql`) and every migration,
runs the tests and drops the database. It refuses non-local hosts.

```bash
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:5432/postgres npm run test:db
```

The connection needs a superuser. The stand-in creates the roles `anon`,
`authenticated` and `service_role` on that server if they do not exist.

## Deploying

Set the variables from `.env.example` (except `TEST_DATABASE_URL`) in your host
**before building**, because `NEXT_PUBLIC_*` values are built into the app. Serve
over HTTPS: session cookies are marked secure in production.

## Project layout

```text
src/
  app/              Routes: public pages, auth, buyer/, seller/, admin/
  components/       Design system (ui/), layout and navigation, form helpers
  features/         One folder per area: auth, account, orders, booking,
                    payments, finance, documents, pricing, sellers, catalog,
                    earnings, claims, notifications, audit
  lib/              Environment, Supabase clients, validation, errors, logging
  proxy.ts          Session refresh and signed-out redirects
supabase/
  migrations/       Database schema, rules and security (apply in order)
tests/
  unit/             Application tests
  db/               Database tests
docs/               Architecture, database and open assumptions
```

## More

- [Architecture and security](docs/ARCHITECTURE.md)
- [Database](docs/DATABASE.md)
- [Payments and the ledger](docs/PAYMENTS.md)
- [Work pool, booking and deadlines](docs/BOOKING.md)
- [Assumptions and open items](docs/ASSUMPTIONS.md)
