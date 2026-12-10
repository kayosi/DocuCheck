# Production readiness

**Status: not ready for real money.** The application is feature-complete for the phases
in the brief and passes its own automated checks, but several things below can only be
settled with your accounts, providers or a lawyer. None of them is claimed to work.

## Verified by automated tests (database, unit and build)

| Requirement | Where it is checked |
| --- | --- |
| A screenshot cannot unlock a document | `tests/db/payments.test.ts`, `audit.test.ts` |
| A reused transaction ID cannot unlock another order | `payments.test.ts`, `audit.test.ts` |
| Two checkers cannot book the same file (concurrent) | `booking-races`, `audit.test.ts` |
| An order progresses without an administrator | `audit.test.ts` (payment to completion by jobs; the only human step is the file scan) |
| A report cannot be delivered with uploads missing | `delivery.test.ts`, `audit.test.ts` |
| A sixth unpaid file is blocked, also under concurrency | `automation.test.ts`, `audit.test.ts` |
| Nobody reaches another person's files, chats, reports, prices | `access.test.ts`, `privileges.test.ts`, `audit.test.ts` (every `admin_*` function refuses buyers, checkers and strangers, authorisation first) |
| Earnings and margin are recorded correctly | `ledger.test.ts`, `audit.test.ts` (ledger, sales report and margin agree) |
| Critical failures alert the administrator | `delivery.test.ts`, `automation.test.ts`, `audit.test.ts` |
| Pay later, credit, cancellation, claims, chat, notices, retention | `automation`, `delivery`, `chat`, `ledger`, `audit` tests |
| AI subscriptions: credit purchase and ledger, quotas, private chats, 24-hour deletion, admin grant and cancel | `subscriptions.test.ts`, `ai-provider.test.ts` |
| Credit top-ups: a claim never creates credit; credit equals the payment record; one use per transaction ID | `topups.test.ts` |
| AI cost tracking and plan-expiry reminders | `ai-costs.test.ts`, `ai-provider.test.ts` |
| Pay-later requests, abandoned-upload clean-up | `pay-later-requests.test.ts` |
| Migrations apply to an existing database | `upgrade.test.ts`, `upgrade-delivery.test.ts` |

Not covered by automated tests: the interface in a real browser against a real Supabase
project, real email or Telegram delivery, real payment provider responses, load.

## Blocks launch

1. **Malware scanner.** None is connected. Every uploaded file waits for an administrator
   to mark it clean in **Scans**. Until a scanner adapter is connected and tested, orders
   do not progress without a person, and this breaks the unattended-operation goal.
2. **Payment provider.** The Binance adapter has never been run against a real account.
   Keep `BINANCE_PAY_VERIFICATION=manual` (administrator confirms payments against the
   provider's own records) until the adapter is verified with provider credentials and
   approval. Confirm the provider's terms allow this use.
3. **Scheduler.** Nothing is scheduled by the repository. Without a caller for
   `/api/jobs/run` nothing moves. Choose and test one, and alert on its failure.
4. **Real Supabase project.** Everything was tested on plain PostgreSQL with a Supabase
   compatibility shim. Run the migrations and the end-to-end flow on a real project,
   including Auth settings and Storage limits, before launch.
5. **Resend and Telegram.** Implemented and tested only against local stand-ins. Verify a
   sending domain, send a real message, register and test the webhook and linking.
6. **Legal review.** The terms, privacy policy and refund policy are templates written
   for this application, not legal advice. Have a lawyer review them for your country
   (for Kenya, including Data Protection Act registration and cross-border transfer rules
   for Supabase, email and Telegram), and set `SITE_OPERATOR_NAME` and `SUPPORT_EMAIL`.
7. **Backups.** Turn on and test them (`docs/BACKUP_RECOVERY.md`).
8. **The Document Checking Website Guide was never available to the assistant.** The
   requirements came from the project instructions and phase prompts. Someone must read
   the guide against `docs/` and the pages and list differences.
9. **Independent security review.** All reviews so far were by the assistant that wrote
   the code. Commission a penetration test.

## Known limitations

- Content-Security-Policy allows inline scripts (Next.js needs nonces for stricter
  rules). Add nonces before launch if you want it.
- No automatic malware scanning, account deletion, email-change flow, or rate limiting
  beyond Supabase Auth's.
- Top-ups have no screenshot upload. The administrator compares the transaction ID, amount,
  currency, receiver and payer with the payment account.
- Contact-detail filtering in chat is a deterrent. People can obscure details.
- One correction round per claim. A suspension for a fake report or leak is lifted only
  by an administrator.
- A checker whose file is still unscanned at the deadline gets no automatic compensation.
- Margin figures exclude payment-provider fees.
- The new-file notice job checks every checker against every open file each minute; fine
  at small scale, untested at volume.
- AI-detection output is shown as an indicator, never as proof; keep it that way in any
  wording you add.

## Before the first real order

- [ ] Scanner connected, or a named person scanning on a schedule
- [ ] Scheduler running and System health green for 24 hours
- [ ] Real Supabase project, migrations applied, buckets private
- [ ] Payments verified end to end with small real transactions
- [ ] Email and Telegram verified end to end
- [ ] Legal pages reviewed, operator details set
- [ ] Backup taken and restored once
- [ ] First administrator created; test accounts removed
- [ ] Guide compared with the product
