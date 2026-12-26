# Firestore data model

This replaces the PostgreSQL schema. It is the design the later phases port into; Phase 11
builds only the rows marked **built**.

## Why it is shaped this way

PostgreSQL enforced the business rules itself (unique indexes, foreign keys, check
constraints, triggers, row locks, and 278 functions). Firestore enforces none of them, so:

- **Every rule lives in server code that runs inside one Firestore transaction.** A
  transaction reads first, then writes, and Firestore retries it if anything it read changed.
  That gives the same protection as a row lock.
- **A value that must be used once becomes a document whose id is derived from it.** Creating
  an existing document fails, so two requests racing for the same transaction ID cannot both
  win. This is `src/lib/store/unique.ts`.
- **Records that must never change are only ever created.** No code path updates or deletes
  them, and clients cannot write at all (`firestore.rules` denies everything).
- **Totals are stored beside the records and updated in the same transaction** (credit
  balance, per-order accounts), because Firestore cannot join or lock-and-sum cheaply.
- **Browsers never touch Firestore.** All access is through the server (Admin SDK), which is
  where permissions are checked, exactly as before.

## Collections

| Collection | Replaces | Notes | Status |
|---|---|---|---|
| `users/{uid}` | `profiles` | role, status (`active`/`suspended`), name, phone. The Firebase Auth user id is the key. Role also lives in the auth token's claims. | session read built |
| `unique/{hash}` | unique indexes | one marker per value that may be used once. The id is a hash of `namespace:value`. | built |
| `counters/{name}` | sequences | order numbers and similar | built |
| `auditLogs/{id}` | `audit_logs` | create-only | built |
| `creditLedger/{id}` | `credit_ledger` | create-only. Each entry carries the balance after it. | built |
| `creditBalances/{buyerId}` | the sum of `credit_ledger` | updated in the same transaction as each entry | built |
| `creditKeys/{hash}` | `idempotency_key unique` | one per posted request, so retries do not post twice | built |
| `creditCancellations/{orderId}` | the one-credit-per-cancelled-order index | | built |
| `journal/{id}`, `journalLines/{id}_{n}` | `ledger_journal`, `ledger_lines` | create-only. Lines are signed integers that sum to zero. | built |
| `orderAccounts/{orderId}` | `order_account_balance()` | per-order account totals and whether a sale was posted | built |
| `orders/{id}`, `orders/{id}/history/{n}` | `orders`, status history | charge snapshot lives on the order; history ids are zero-padded sequence numbers | engine built |
| `documents`, `uploads` | `documents`, `document_uploads` | files live in Cloud Storage, private | Phase 13 |
| `assignments/{id}`, `sellers/{uid}`, `sellerRates/{id}` | `order_assignments`, `seller_profiles`, `seller_rates` | the two-job limit is a query on `orders` (assigned to the seller) inside the booking transaction | engine built |
| `providerTransactions/{id}`, uniqueness by transaction ID | `provider_transactions` | | Phase 14 |
| `payments`, `topups`, `paymentMethods`, `exchangeRates` | same names | | Phase 14 |
| `payLater/{buyerId}`, `payLaterRequests` | `pay_later_*` | | Phase 15 |
| `claims`, `chats`, `reports` | same names | | Phase 16 |
| `earnings`, `payouts` | same names | | Phase 17 |
| `aiServices`, `plans`, `subscriptions`, `aiConversations`, `aiMessages` | same names | messages carry `expiresAt`; the scheduler deletes them | Phase 18 |
| `notifications`, `outbox` | same names | | Phase 16 |
| `jobRuns` | `job_runs` | | Phase 19 |

## Conventions

- Money: integer KES cents. Foreign amounts (USDT, 8 decimals): decimal **strings**.
- Times: ISO-8601 strings in UTC.
- Ids: random UUIDs, except where the id is derived from a value on purpose (above).
- No `undefined`: write `null`.

## Known limits of Firestore to design around

- About one sustained write per second to a single document. Hot totals (such as one global
  "sales" figure) are therefore computed with aggregate queries over the journal, not kept in a
  single document.
- A transaction can touch at most 500 documents.
- Equality filters plus one ordering need a composite index. Each phase adds the indexes its
  queries need to `firestore.indexes.json`, and the emulator tests fail if one is missing.
- No full-text or substring search. Admin search will match on exact or prefix values.
