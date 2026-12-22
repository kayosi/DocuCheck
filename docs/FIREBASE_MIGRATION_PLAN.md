# Moving Academic Tools Hub from Supabase to Firebase

> **Decision (December 2026): the data stays in Supabase.** Phases 12 to 20 are not being
> built. The reason is that every database call identifies the user through the Supabase
> sign-in, so sign-in and data cannot move separately: it would be one cut-over of about 278
> database functions and 72 files, with no benefit until the end and no way to test it against
> real Firestore where it was written. The Phase 11 foundation (`src/lib/store`,
> `src/lib/firebase`, the rules and App Hosting settings) is kept, unused by the running site,
> for the day this is reopened. If you would rather not carry it, it can be removed without
> touching anything else. The alternative worth costing first is Firebase with Cloud SQL
> Postgres, which keeps the SQL and its tests.

The plan below is what the full move would involve.

The move is done in phases. After every phase the project builds and its tests pass.

| Phase | What moves | Status |
|---|---|---|
| 11 | Foundation: transaction layer, credit ledger and journal, unique values, counters, audit, Firebase Admin setup, session cookies, locked-down rules, App Hosting config, hosting guide | **This delivery** |
| 12 | Sign-up and sign-in (email and phone) on Firebase Auth, profiles, roles, the admin bootstrap, route protection | next |
| 13 | Orders, document upload and download (Cloud Storage), booking, deadlines | |
| 14 | Payments, transaction verification, credit top-ups | |
| 15 | Pay later | |
| 16 | Claims, chat, reports, notifications and the outbox | |
| 17 | Earnings and payouts | |
| 18 | AI subscriptions and chats | |
| 19 | Scheduler on Cloud Scheduler, system health, retention | |
| 20 | Switch over: remove Supabase code and packages, data export and import, cut-over runbook | |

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
