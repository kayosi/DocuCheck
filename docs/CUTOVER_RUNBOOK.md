# Cut-over runbook: Supabase to Firebase

**Status: not ready to run yet.** The remaining gaps are: phone sign-in is not built on
Firebase (people who signed up with only a phone number cannot sign in; the import dry run
counts them), the email links need the action URL set in the Firebase console (see
`FIREBASE_STEP_BY_STEP.md`, 10.5b), and the Supabase code and packages are still in the project.
Homework help, support chat, payment screenshots, the admin order pages and password reset now
run on Firestore. See `docs/FIREBASE_MIGRATION_PLAN.md`, row 20.

## What moves, and what does not

The import carries the **standing** data only:

| Carried over | How |
|---|---|
| People: email, name, role, status, phone, verified flag | Firebase Authentication, same ids |
| Passwords | Supabase bcrypt hashes imported as they are. People sign in with their old password. |
| Checkers: status, delivery time, Telegram link, suspension | `sellers` |
| Check types, buyer prices, approved checker rates | same ids |
| Exchange rate, payment details | only if the new site has none yet |
| AI plans, AI service settings (switched **off**), active subscriptions | subscriptions come back as admin grants with the days left and the plan's full message quota |
| Pay-later approvals | `payLaterAccounts` |
| Website credit | one audited "opening balance" entry per buyer, so the ledger balances |

**Not carried:** orders, uploaded documents and reports, payments, chats, claims, earnings
history, payouts, notifications, support and homework conversations, audit history. Keep the
Supabase project (or a full database dump and a storage download) as the archive. Delete
nothing there for at least the period your accounting needs.

Because of that, **everything in flight must be finished first.** The export contains a
checklist, and the import refuses to run while any of these is above zero:

1. orders not completed or cancelled
2. pay-later orders not yet paid
3. checker earnings not yet paid out (record the payouts)
4. open claims
5. payments waiting to be checked
6. credit top-ups waiting to be checked
7. pay-later requests waiting for a decision

The old administrator is not imported. Sign up again on the new site and promote yourself.

## Before the day

1. Everything in `docs/HOSTING-FIREBASE.md` is done: project, App Hosting, Storage CORS,
   `FIREBASE_WEB_API_KEY`, Email/Password sign-in, `firebase deploy --only firestore:indexes`
   (wait for the indexes to finish building), `firebase deploy --only firestore:rules`.
2. `npm run test:emulator` has passed on your computer.
3. The site works on a `*.hosted.app` address with `BACKEND=firebase`: sign up, sign in, place
   a test order, pay with test credit, deliver, pay out. Use a throw-away account.
4. You have a database dump of Supabase and a download of its storage buckets, stored
   somewhere other than the Supabase project.

## The day

1. **Stop new business on the old site.** Close booking in the administrator's settings and
   tell buyers. Let current orders finish. Settle everything in the list above.
2. **Export.** In the Supabase SQL editor run `scripts/supabase-export.sql`. Copy the single
   value of the `export` column into `export.json`. Check the `preflight` block shows zeros.
3. **Prepare the new site.** Set `BACKEND=firebase` and `MIGRATION_ENABLED=true` on App Hosting
   and roll out. Sign up with your own email, then
   `FIREBASE_PROJECT_ID=... node scripts/firebase-make-admin.mjs you@example.com`. Sign in again.
4. **Check the file.** Open `/admin/migration`, choose `export.json`, press *Check the file*.
   Read the counts. Nothing is written yet.
5. **Import.** Press *Import now*. It reports what it created and what it skipped (for
   example a person whose address already has another account). Running it twice is safe.
6. **Verify**, with the old site still up beside it:
   - the number of people and checkers match the old admin pages;
   - three buyers with credit see exactly the old balance;
   - a checker signs in with their old password, sees their rates, and (once you open
     booking) can book a test file;
   - prices, exchange rate and payment details are right;
   - the Firebase health page shows every job running.
7. **Set the things the import leaves off:** open booking, switch the AI services on after
   entering the model names, and set the Telegram webhook to the new site.
8. **Switch over.** Point the domain at App Hosting and update the Supabase auth site URL and
   the payment provider's callbacks. Remove `MIGRATION_ENABLED` and roll out again so the
   import page is off.
9. **Tell people** that open files from before the move are on the old record, and where to
   ask.

## If something is wrong

- *Before step 8:* nothing public has changed. Fix and re-run the import (it skips what exists),
  or delete the Firebase test data and start again.
- *After step 8:* point the domain back to the old host. Credit posted on the new site since
  the switch must be copied back by hand, so do this only for a serious fault.

## Not covered here

Removing the Supabase code and packages. That is a later change, after the new site has run
a full billing cycle and the archive is safe.
