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
| Oversight | `audit_logs` |

`buyer_credit_balances` is a view over `credit_ledger`. `unused_payment_records`
and `open_payment_mismatches` are the administrator's queues, and
`ledger_balances` totals the ledger.

Buyer prices and seller rates are in separate tables from `orders`, because both
sides can read an order row.

## Who can read what

Anonymous visitors can read nothing. The administrator can read everything. A
suspended account can read only its own profile.

| Data | Buyer | Seller |
| --- | --- | --- |
| Orders | own | assigned to them (assigned, delivered, completed) |
| Documents | own | clean files, while assigned or delivered, if unsuspended |
| Uploads in progress | own | no |
| Reports | own, after delivery | own, while assigned or delivered, if unsuspended |
| Current buyer prices and payment methods, exchange rates | yes | no |
| Order charges, payment requests, payments, screenshot records, credit, pay later | own | no |
| Notes on credit entries | no | no |
| Records of money received, reviews, sync state, ledger | no | no |
| Seller rates, assignments, earnings, payouts | no | own |
| Claims | own | about their work |
| Notifications | own in-app | own in-app |
| Status history, audit log | no | no |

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

Every administrator decision writes a named audit entry (for example
`seller.suspended`) with the reason, in the same transaction. Row triggers also
record the changed rows.

The service role alone may call `record_upload_inspection`,
`record_document_scan`, `record_evidence_inspection`,
`record_provider_transaction`, `verify_pending_payment`, `claim_provider_sync`
and `finish_provider_sync`.

Limits: three applications and 20 rate or delivery time changes per account in 24
hours; 20 uploads an hour; 10 unpaid orders whose deadline has not passed; rates
and prices from KES 1 to KES 100,000. Per buyer and hour: eight payment
submissions, including refused duplicates, and 20 screenshot uploads.

## Locking

Money functions lock in one order: the buyer's profile (buyer actions), the
order, the payment, the charge, then the buyer's credit. Keep it in new code.

## Left to the workflow phases

These need timing, background jobs or decisions not yet built:

- First-time buyers paying first, pay-later approval, due times, reminders and
  automatic suspension.
- Matching a seller's delivery time to the deadline, and requiring and using the
  approved rate when booking.
- Reopening missed uploads, cancelling at the deadline (including unpaid orders
  whose deadline has passed) and issuing credit.
- Releasing the assignment when an order is reopened.
- Recording payouts.
- Completing delivered orders, which also ends the seller's file access.
- The 30-minute claim and response windows, payment holds and suspensions.
- Counting three missed deadlines in a day, and seller performance figures
  (derivable from assignments, history and claims).
- Chat tables.

## Notes for later work

- Cancel orders with `private.cancel_with_credit`, which returns money as credit,
  removes debt, releases the assignment and posts the ledger.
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
