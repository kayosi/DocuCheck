> **Archive.** This describes the old Supabase/PostgreSQL version. The app now runs only on Firebase; see `FIREBASE_DATA_MODEL.md`.

# Moving Academic Tools Hub from Supabase to Firebase

> **Decision (December 2026): everything moves to Firebase, with Firestore as the database.**
> This reverses an earlier note that kept the data in Supabase. Supabase stays the live
> backend until phase 20; Firebase code is built next to it and chosen with `BACKEND=firebase`.
> Until phase 20 a Firebase-backed run is for development only, because pages not yet moved
> still read Supabase.
>
> Scope note: the code base also holds features added after this plan was first written. Each
> must move with its phase: support chat and Contact us (phase 16), Homework help (phase 16),
> wallet top-ups (phase 14), pay-later requests (phase 15), AI usage and costs (phase 18), the
> health page and storage checks (phase 19). Phone sign-in needs a browser reCAPTCHA step and
> is tracked as its own item after phase 12.

The move is done in phases. After every phase the project builds and its tests pass.

| Phase | What moves | Status |
|---|---|---|
| 11 | Foundation: transaction layer, credit ledger and journal, unique values, counters, audit, Firebase Admin setup, session cookies, locked-down rules, App Hosting config, hosting guide | delivered |
| 12 | Sign-up and sign-in (email and phone) on Firebase Auth, profiles, roles, the admin bootstrap, route protection | **Email part delivered**: sign-up, sign-in, reset, session, route protection. Phone sign-in not yet |
| 13 | Orders, document upload and download (Cloud Storage), booking, deadlines | **Delivered**: engine, documents, Cloud Storage adapter, and the order flow wired in behind `BACKEND` (new order, orders list and detail, cancel, upload, download, seller pool, booking, deadline sweep). Not yet: reports, claims, payments on the order page (phases 14 and 16) |
| 14 | Payments, transaction verification, credit top-ups | **Part a delivered**: payment requests, submit/withdraw, provider-record verification, admin confirm/reject/dismiss, website credit, buyer views, payment checker. **Part b1 delivered**: credit a record, record a receipt, adjust credit, cash refund, admin cancel. **Part b2 delivered**: admin finance reads, credit top-ups, admin pricing / exchange rate / payment methods / check types. Not yet: admin pricing and catalogue writes, payment screenshot upload |
| 15 | Pay later | **Delivered**: approval, use, requests, one-hour clock (`prepareStartPaymentClock`, to be called by report delivery in phase 16), reminders and suspension (`processPaymentDues`, to be run by the phase 19 scheduler), admin lists |
| 16 | Claims, chat, reports, notifications and the outbox | **16a + 16b delivered**: reports and delivery (16a); claims (30-minute windows, correction mode, escalation, admin decisions, serious-claim suspension and earnings hold, system cases), order chat with attachments and scans, notification list, and the email/Telegram outbox with retries. **Still to do**: raising payment cases automatically, closing claims when an admin cancels an order, Telegram linking for checkers, homework and support chat |
| 17 | Earnings and payouts | Done in code (Firestore, tests on in-memory store). Payout reference uniqueness relies on the store reporting "already exists"; verify on emulator. |
| 18 | AI subscriptions and chats | Done in code: services, plans, buying with credit, private chats (24-hour text), usage and costs, reminders, purge. Provider calls not run live. |
| 19 | Scheduler on Cloud Scheduler, system health, retention | Partly done: job leases, run log, unpaid-order cancellation, housekeeping, health page, Telegram linking. Not ported: new-file announcements, daily summary, retention and AI-chat purge. |
| 20 | Switch over: remove Supabase code and packages, data export and import, cut-over runbook | **Partly done**: checker onboarding on Firestore (applications, approval, rates, suspension), audit log, profile edit; Supabase export query, admin-only import (people with passwords, checkers, catalogue, prices, rates, payment details, AI plans, pay-later approvals, website credit), and `docs/CUTOVER_RUNBOOK.md`. **Homework help, support chat and Contact us (phase 21) now run on Firestore.** **Payment screenshot upload and the admin order pages (booking switch, release a checker, all-orders list, documents, assignments) run on Firestore (phase 22). Phase 24: the health page checks Cloud Storage (exists, private, can sign links), and three automated sweeps (`no-supabase-queries`, `no-supabase-actions`, `supabase-sweep` tests) fail if any query or action reaches Supabase on `BACKEND=firebase`. Phase 23 moved password reset, password change, sign-out-other-devices and the email-confirm link to Firebase.** **Not done**: and phone sign-in are still Supabase-only, so the site cannot yet run fully on Firebase. Supabase code and packages are not removed. |

## What does not change

Pages, components, wording, business rules, the roles, the privacy rules and the buyer,
seller and administrator screens. Only what is underneath them changes.

## What the move cannot give you

- **PostgreSQL's guarantees for free.** They are rebuilt in code and proven by one test suite
  that runs against the in-memory store and the real Firestore emulator
  (`tests/store/contract.ts`). Phase 11 was tested only against the in-memory store because the
  emulator could not be downloaded where it was built. **Run `npm run test:emulator` on your
  machine before relying on any of it.**
- **Reports and joins.** Finance and admin summaries that were one SQL query become several
  aggregate queries, and some become precomputed totals.
- **A data migration.** Existing Supabase data is not copied automatically. If you already have
  real orders or money recorded, Phase 20 includes an export and import with a check that totals
  match. If you are still testing, start fresh and skip it.

## Cut-over rule

Supabase stays the live system until Phase 20. Nothing in Phases 11 to 19 changes how the running
site behaves.
