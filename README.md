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

Next.js 16 (App Router), React 19, TypeScript, Tailwind CSS 4, Zod, Vitest, on Google
Firebase only: Firestore, Cloud Storage (private), Firebase Authentication (email and
password), App Hosting and Cloud Scheduler.

TypeScript 6 and ESLint 9 are pinned on purpose: the Next.js lint plugins do not
yet support the newer major versions.

## Requirements

- Node.js 22.12 or newer (24 also works)
- A Firebase project on the Blaze plan
- Only for `npm run test:emulator`: Java 21 or newer and the Firebase CLI

## Setup

### 1. Install

```bash
npm ci
cp .env.example .env.local
```

Fill in `.env.local`. `.env.example` explains every variable. For local work run
`gcloud auth application-default login` (or start the emulators with `npm run emulators`).

### 2. Create the Firebase project

Follow [docs/FIREBASE_STEP_BY_STEP.md](docs/FIREBASE_STEP_BY_STEP.md): it covers Firestore,
Storage, sign-in, rules, indexes, CORS, hosting and the scheduler.

### 3. Run

```bash
npm run dev
```

Open http://localhost:3000.

### 4. Create the administrator

Sign up in the app with an address used only for administration, then run once:

```bash
FIREBASE_PROJECT_ID=your-project node scripts/firebase-make-admin.mjs you@example.com
```

Sign out and in again. Protect that Google and email account with multi-factor authentication.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run dev` | Development server |
| `npm run build` / `npm start` | Production build and server |
| `npm run lint` | Lint |
| `npm run typecheck` | Type check |
| `npm test` | Unit tests (in-memory database) |
| `npm run test:emulator` | Same rules against the Firestore emulator (needs Java 21+) |
| `npm run check` | Lint, type check, unit tests and build |

In development, `/dev/design-system` shows every interface component. It returns
404 in production.

### 5. Open seller applications

1. Sign in as the administrator and add at least one check type under
   **Check types**. Applicants propose a rate for each type, so applications stay
   closed until one exists.
2. A person registers, then applies under **Become a checker**. They need an
   account with no orders or credit.
3. Review the application under **Sellers**. Approval turns the account into a
   checker account.
4. Open the checker and approve or set their rates.

### 6. Open ordering

Buyers can order once all of these exist:

1. An available check type (**Check types**).
2. A buyer price for it, per delivery time (**Pricing**).
3. The KES per USDT exchange rate (**Pricing**).
4. At least one payment method: where buyers send money, and how payments to it
   are checked (**Pricing**).

Uploads go from the browser straight to the private Cloud Storage bucket with a
short-lived signed link, so the bucket needs the CORS settings in `storage-cors.json`.
The server then reads each file once to inspect it; allow enough memory and time for that.

No malware scanner is connected. Every document stays **Waiting for security
scan**, which keeps it from checkers, until you
[record your own scan](docs/BOOKING.md#scanning-documents-by-hand). See also
[Architecture](docs/ARCHITECTURE.md#malware-scanning).

### 7. Confirm payments

Open **Payments** to confirm, reject or resolve what buyers send. **Finance**
shows the ledger, buyer credit and cash refunds. To check Binance Pay payments
automatically, and to schedule the checks, follow
[Payments](docs/PAYMENTS.md).

### 8. Open booking (testing only for now)

1. Set `CRON_SECRET` and have Cloud Scheduler call `/api/jobs/run` every minute
   (it runs every job, including deadlines and notifications).
2. Under **Orders**, open each paid order, scan its document yourself and record
   the result.
3. Choose **Open booking**.

Read [Work pool, booking and deadlines](docs/BOOKING.md) and
[Delivery, disputes and chat](docs/DELIVERY.md) first. 

## Deploying

Set the variables from `.env.example` in `apphosting.yaml` (public values) or Secret Manager
(secrets) **before building**, because `NEXT_PUBLIC_*` values are built into the app. Serve
over HTTPS: session cookies are marked secure in production. Full steps:
[docs/FIREBASE_STEP_BY_STEP.md](docs/FIREBASE_STEP_BY_STEP.md).

## Project layout

```text
src/
  app/              Routes: public pages, auth, buyer/, seller/, admin/
  components/       Design system (ui/), layout and navigation, form helpers
  features/         One folder per area: auth, account, orders, booking,
                    payments, finance, documents, pricing, sellers, catalog,
                    earnings, claims, notifications, audit
  lib/              Environment, Firebase and store layer, validation, errors, logging
  proxy.ts          Signed-out redirects
firestore.rules, storage.rules, firestore.indexes.json, apphosting.yaml
supabase/           Archive of the old database (not used by the app)
tests/
  unit/             Application tests
  emulator/         Tests against the Firestore emulator
docs/               Architecture, database and open assumptions
```

## More

- [Architecture and security](docs/ARCHITECTURE.md)
- [Firestore data model](docs/FIREBASE_DATA_MODEL.md)
- [Deploying on Firebase](docs/FIREBASE_STEP_BY_STEP.md)
- [Payments and the ledger](docs/PAYMENTS.md)
- [Work pool, booking and deadlines](docs/BOOKING.md)
- [Assumptions and open items](docs/ASSUMPTIONS.md)
