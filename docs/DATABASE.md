> **Archive.** This describes the old Supabase/PostgreSQL version. The app now runs only on Firebase; see `FIREBASE_DATA_MODEL.md`.

# Database

Migrations are in `supabase/migrations`. Never edit one after it has been applied
to a shared database; add a new one.

Money is stored in integer KES cents (`*_kes_cents`). USDT amounts are exact
numerics. All times are `timestamptz`; the interface shows East Africa Time.

## Tables

| Area | Tables |
| --- | --- |
| Users and roles | `profiles` (role: buyer, seller, admin) |
| Sellers | `seller_applications`, `seller_profiles`, `seller_rates` |
| Pricing | `service_types`, `buyer_prices`, `exchange_rates`, `payment_methods` |
| Orders | `orders`, `order_assignments`, `order_status_history` |
| Files | `document_uploads`, `documents`, `reports` |
| Buyer money | `order_charges`, `payment_requests`, `payments`, `payment_evidence_uploads`, `payment_reviews`, `credit_ledger`, `pay_later_accounts` |
| Money received | `provider_transactions`, `provider_transaction_uses`, `provider_sync_state` |
| Ledger | `ledger_journal`, `ledger_lines` |
| Seller money | `seller_earnings`, `seller_payouts` |
| Disputes and messages | `claims`, `notifications` |
| Oversight | `audit_logs`, `marketplace_settings` (booking switch), `job_heartbeats` |

`buyer_credit_balances` is a view over `credit_ledger`. `unused_payment_records`
and `open_payment_mismatches` are the administrator's queues, and
`ledger_balances` totals the ledger.

Phase 6 adds `report_uploads` (a checker's files before they are delivered),
`claim_events` (append-only claim history), `chat_messages` and `chat_uploads`
(append-only conversations), and the notification queue columns. `reports` holds
only clean delivered files. None of these can be read by buyers or checkers
directly: `reports`, `claims`, `report_uploads`, `claim_events` and the chat tables
are administrator-only, and each side reads its own through a function
(`buyer_order_reports`, `seller_report_files`, `buyer_claims`, `seller_claims`,
`chat_messages_for`, `chat_attachment`) that never returns the other party's
identity, file names or money.

Buyer prices and seller rates are in separate tables from `orders`, because both
sides can read an order row.

## Who can read what

Anonymous visitors can read nothing. The administrator can read everything. A
suspended account can read only its own profile.

| Data | Buyer | Seller |
| --- | --- | --- |
| Orders | own | assigned to them (assigned, delivered, completed) |
| Documents | own | no rows; `seller_job_documents` for a held job |
| Uploads in progress | own | no |
| Reports | own, after delivery | own, while assigned or delivered, if unsuspended |
| Current buyer prices and payment methods, exchange rates | yes | no |
| Order charges, payment requests, payments, screenshot records, credit, pay later | own | no |
| Notes on credit entries | no | no |
| Records of money received, reviews, sync state, ledger | no | no |
| Seller rates, assignments, earnings, payouts | no | own |
| Claims | own | about their work |
| Notifications | own in-app | own in-app |
| Status history, audit log, booking switch, job runs | no | no |

A document row carries the buyer's file name and id, so checkers cannot read it.
`seller_job_documents` gives the type, size and private storage path of clean
files while the checker is approved, unsuspended and either on time or finished
and not yet closed.

An assigned checker can read the order row, which includes the buyer's internal
id. It does not give access to the buyer's name or contacts.

Checkers see orders they do not hold only through `seller_open_jobs`: no buyer, no
price, nothing about the file. `seller_jobs` also lists jobs taken back from them,
without the order's current state.

Buyers see their own order history through `order_timeline`, which returns only
statuses and times.

## Rules enforced now

| Rule | How |
| --- | --- |
| Only listed order status changes | trigger; mirrored in `features/orders/status.ts` |
| No file release without payment, spent credit or approved pay later | constraint and trigger |
| At most five unpaid pay-later orders | trigger with row lock |
| Verified payment matches amount, currency and receiver, and has a payment time | constraint |
| Verified payment matches a stored record by id, amount, currency, receiver and time | trigger |
| A record of money is used once, for one payment or one credit | primary key and triggers |
| One record per transaction id; records are never changed | unique index, trigger |
| One pending payment per order | unique index |
| Payment instructions are snapshots, replaced rather than edited | triggers |
| Every ledger entry balances and is posted by the source row's trigger | deferred constraint triggers |
| A cash refund cannot exceed credit; its reference is used once | function, unique index |
| Transaction id cannot back two live payments | unique index, restricted characters |
| Verified, mismatched and rejected payments are final | trigger |
| One seller per order; no direct reassignment | trigger and unique index |
| Only active sellers; at most two active jobs | trigger with advisory lock |
| Booking only while open, of a released, clean order, at the approved rate the checker saw, with time to spare | `book_order` under row locks |
| A checker never gets back an order they held | `book_order` |
| One open assignment per order | unique index |
| Late checkers lose file access at once | `seller_job_documents` |
| Missed upload times recorded, order reopened or cancelled with credit | `process_order_deadline` |
| Three missed uploads in one Kenyan day suspend the checker | `process_order_deadline` |
| Suspension takes back open jobs | trigger |
| The buyer's deadline never changes | trigger |
| A scan result is final | functions update only pending or failed files |
| No delivery with a missing or unscanned required report, including a screenshot the buyer asked for | trigger |
| Order price and USDT amount computed from current price and rate | `place_order` |
| One order per upload, only from an accepted, unexpired upload of the buyer's own | `place_order` and unique key |
| Order requirements and deadline cannot change | trigger |
| Buyer cancels only while awaiting payment with no live payment or credit | `cancel_order` |
| No new payment on a cancelled order | trigger |
| One current price per check and delivery time, and one payment method per currency | unique indexes |
| Every status change recorded | trigger |
| One cancellation credit per order; balance never negative | unique index, trigger with lock |
| Earnings match the assignment's agreed rate; paid and voided are final | triggers |
| Financial, history and audit records cannot be deleted | privileges and triggers |
| Ledger, payouts, exchange rates and audit log cannot be edited | privileges and triggers |
| Sensitive changes audited | triggers |
| Accounts do not switch between buying and selling once active | trigger |

## Functions signed-in users may call

Each checks the caller itself. Nothing else is executable by signed-in users.

| Function | Caller |
| --- | --- |
| `register_upload`, `place_order`, `cancel_order` | active buyer, own records |
| `register_evidence_upload`, `submit_payment`, `withdraw_payment`, `apply_credit` | active buyer, own records |
| `admin_confirm_payment`, `admin_reject_payment`, `admin_dismiss_mismatch` | administrator |
| `admin_quote_record_credit`, `admin_credit_record`, `admin_record_receipt` | administrator |
| `admin_adjust_credit`, `admin_record_cash_refund`, `admin_cancel_order` | administrator |
| `admin_find_buyers`, `admin_credit_notes`, `admin_ledger_check` | administrator |
| `order_timeline` | the order's buyer, or administrator |
| `set_buyer_price`, `retire_buyer_price`, `set_exchange_rate` | administrator |
| `set_payment_method`, `retire_payment_method` | administrator |
| `submit_seller_application`, `withdraw_seller_application` | active buyer, own application |
| `propose_seller_rate`, `set_delivery_time` | approved, unsuspended checker |
| `review_seller_application`, `decide_seller_rate`, `set_seller_rate` | administrator |
| `suspend_seller`, `reinstate_seller` | administrator |
| `create_check_type`, `set_check_type_active` | administrator |
| `admin_account_contact` | administrator |
| `seller_booking_status`, `seller_jobs`, `seller_job_documents` | checker, own records (a suspended one gets no files) |
| `seller_open_jobs`, `book_order` | approved, unsuspended checker |
| `admin_set_booking`, `admin_release_order`, `admin_record_document_scan`, `admin_order_queue` | administrator |

Every administrator decision writes a named audit entry (for example
`seller.suspended`) with the reason, in the same transaction. Row triggers also
record the changed rows.

The service role alone may call `record_upload_inspection`,
`record_document_scan`, `record_evidence_inspection`,
`record_provider_transaction`, `verify_pending_payment`, `claim_provider_sync`,
`finish_provider_sync`, `due_deadlines`, `process_order_deadline` and
`record_job_run`.

Limits: three applications and 20 rate or delivery time changes per account in 24
hours; 20 uploads an hour; 10 unpaid orders whose deadline has not passed; rates
and prices from KES 1 to KES 100,000. Per buyer and hour: eight payment
submissions, including refused duplicates, and 20 screenshot uploads.

## Locking

Money functions lock in one order: the buyer's profile (buyer actions), the
order, the payment, the charge, then the buyer's credit. Functions that change an
assignment lock the checker's `seller_profiles` row before the order, then the
claim, then money. Keep both in
new code.

## Left to the workflow phases

These need timing, background jobs or decisions not yet built:

- First-time buyers paying first, pay-later approval, due times, reminders and
  automatic suspension of pay later.
- Cancelling unpaid orders whose deadline has passed.
- Recording payouts.
- Ending the checker's file access when an order completes.
- Seller performance figures (derivable from assignments, history and claims).

## Notes for later work

- Cancel orders with `private.cancel_with_credit`, which returns money as credit,
  removes debt, releases the assignment and posts the ledger.
- Create notifications with `private.notify`, and release jobs with
  `private.reopen_order`.
- Delivery must refuse a late upload, or decide how it counts: the deadline job
  treats every order still assigned after its upload time as missed.
- Never cancel an order that has a pending payment: decide the payment first.
  Money verified after a cancellation would not be credited automatically.
- Recording a seller earning also recognises the order's sale in the ledger.

- New tables are not readable by signed-in users until a migration grants access,
  enables row level security and adds policies.
- New functions are executable by `PUBLIC` by default in PostgreSQL: revoke that
  in the same migration. `test:db` checks anonymous access.
- `claims.resolution_note` and `orders.cancellation_reason` are visible to both
  sides. Do not write prices or rates in them.
- Seller-facing screens must not show the buyer's identity unless a feature needs it.
