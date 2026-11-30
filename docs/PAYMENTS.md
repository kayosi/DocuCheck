# Payments and financial control

> **The Binance integration has not been tested against the live API.** It was
> written from Binance's published documentation and official connector and
> tested only against stand-ins. Leave verification on `manual` until you have
> completed [the live test](#test-binance-on-your-own-account).

## How a payment works

1. When an order is placed, the application records what the buyer is asked to
   pay: amount, currency, receiving account and instructions (`payment_requests`).
   A new payment method or applied credit replaces these; earlier ones are kept.
2. The buyer pays outside the application, then submits the transaction ID and,
   optionally, a screenshot. The payment is **pending**.
3. The payment is compared with a **trusted record** of money received: one
   fetched from the provider's API, or one an administrator enters from the
   receiving account.
4. On a match the payment is **verified** and the order is released to checkers.
   Anything else leaves the order locked.

Three parts are kept separate:

| Part | Question | Where |
| --- | --- | --- |
| Verification | Is the money real, and is it what was asked for? | `features/payments`, `private.decide_payment` |
| Order workflow | What does funding do to the order? | `private.settle_order`, `private.cancel_with_credit` |
| Bookkeeping | Where did the money go? | triggers into the ledger |

## What must match

| Detail | Rule |
| --- | --- |
| Transaction ID | Same ID, ignoring letter case. One record per ID. |
| Currency | Identical. |
| Amount | Exactly equal. More or less is a mismatch. |
| Receiver | The account the buyer was told to pay. |
| Time | No earlier than 5 minutes before the order was placed, and not in the future. |

A database trigger refuses to mark any payment verified without a stored record
that satisfies these rules, including a direct write by the application server. A
record can be used once: for one order payment, or as credit for one buyer. A
screenshot takes no part in the decision.

## Verification modes

Set `BINANCE_PAY_VERIFICATION`.

| Mode | Binance records | Who confirms |
| --- | --- | --- |
| `manual` (default) | Not fetched | An administrator, from their own account |
| `assisted` | Fetched | An administrator, against the fetched record |
| `automatic` | Fetched | The system, when every detail matches |

Only payment methods saved as **Against Binance Pay records** (USDT, numeric
Binance ID) can be checked automatically. KES and other methods, including
mobile money, are always confirmed by hand. If the Binance settings are
incomplete or wrong, the application falls back to `manual` and says why under
**Payments**.

## Manual confirmation

Open **Payments**, then the payment.

1. Find the transaction in **your own** account or statement. Never rely on the
   buyer's screenshot.
2. Enter the currency, amount, receiving account and time exactly as shown. The
   form is deliberately not filled in for you.
3. If anything differs, the application refuses. Tick the box only when your
   entries are exactly what the account shows; the payment is then recorded as a
   mismatch and nothing is unlocked.
4. If no such money arrived, **reject** with a reason. The buyer sees it and can
   submit another ID.

A record entered by hand cannot be edited or deleted. If you recorded money
wrongly, correct the effect with a credit adjustment and note why.

## Exceptions

| Situation | What happens | What you do |
| --- | --- | --- |
| No record yet | Stays pending | Wait, check Binance, or confirm or reject by hand |
| Wrong amount, account, currency or time | Mismatch; order stays locked | Turn the money into credit, or close without credit |
| ID already submitted or used | Refused and logged | Review under **Reused transaction IDs** |
| Buyer mistyped the ID | Buyer withdraws it while pending | Nothing |
| Confirmed after the deadline | Order cancelled, full value credited | Nothing, or refund in cash |
| Money nobody submitted | Listed as unclaimed (fetched records) | Open the buyer under **Finance**, enter the ID, add credit |
| Money with no record at all | Not visible to the application | **Record money you received** on the buyer's page |

Before crediting money to a buyer, make sure it came from them. Anyone who knows
a transaction ID can submit it.

## Credit and refunds

- A buyer's balance is the sum of their `credit_ledger` entries and cannot go
  below zero.
- Cancelling an order returns everything paid or applied to it as credit, and
  removes anything unpaid.
- Money turned into credit is valued in KES at the rate quoted on the order it
  was submitted for, otherwise at the current rate, rounded down.
- A **cash refund** is money you send yourself. Record it with its method and
  reference; it is deducted from the buyer's credit, and a reference can be used
  once. To refund an open order, cancel it first.
- Credit adjustments need a reason. Buyers see the entry, not your note.

## Ledger

Every verified payment, credit entry, earning, payout and cancelled debt is posted
by a database trigger as a balanced double entry in KES cents. Entries cannot be
changed or removed; corrections are new entries.

| Account | Meaning |
| --- | --- |
| Cash | Confirmed money in, less refunds and payouts |
| Held for open orders | Paid for orders not yet delivered |
| Owed by buyers | Delivered but unpaid |
| Website credit owed | Buyers' credit balances |
| Owed to checkers | Earnings not yet paid out |
| Sales | Value of delivered orders |
| Checker earnings | Cost of delivered orders |
| Credit adjustments | Credit you added, less credit you removed |

**Platform margin** is sales less checker earnings and credit adjustments. A sale
is recognised when the checker's earning is recorded. **Finance** runs a check of
the ledger against the source records each time it loads.

Limits of these figures:

- A USDT payment counts as the KES value it settles. The USDT amount is rounded
  up to cents, so you receive slightly more than that value; the difference is
  not shown in KES. The USDT actually received is kept on each entry.
- Provider fees, exchange differences and your own transfers are not recorded.
- The check does not compare the ledger with your real account balances.
  Reconcile those yourself.

## Binance setup

1. Create an API key with **reading** enabled only. Do not enable trading,
   withdrawals or transfers. Restrict it to your server's IP address.
2. Set `BINANCE_API_KEY`, `BINANCE_API_SECRET` and
   `BINANCE_PAY_VERIFICATION=assisted` on the server. Restart.
3. Under **Pricing**, save the USDT payment method with your numeric Binance ID
   as the receiver and **Against Binance Pay records**.
4. Set up the [scheduler](#scheduler).

Check that Binance's terms and your local law allow you to use a personal or
merchant account to receive these payments.

### What the adapter does

`features/payments/providers/binance-pay.ts` calls
`GET /sapi/v1/pay/transactions`, signed with HMAC-SHA256, and keeps only incoming
`PAY` and `C2C` entries that name a receiving Binance ID. It never sends money.

- One check makes at most seven requests and looks back at most 89 days.
- The call has a high request weight, so checks are limited to one every 20
  seconds across all servers, and longer after a rate limit or key error.
- Redirects are refused, and errors never include the key or signed address.

Sources: [Binance Pay REST API](https://developers.binance.com/docs/pay/rest-api)
and the [official JavaScript connector](https://github.com/binance/binance-connector-js).
Confirm there that the endpoint, fields and limits are still current.

### Test Binance on your own account

Two assumptions are unproven and decide whether verification works at all:

- the transaction ID a payer sees in the app is the API's `transactionId`;
- incoming transfers include `receiverInfo.binanceId` equal to your Binance ID.

In `assisted` mode, with small real amounts:

1. Place an order and pay it from a second Binance account.
2. Submit the ID exactly as the **payer's** app shows it.
3. Under **Payments**, choose **Check Binance now** and open the payment. A record
   marked **Fetched from Binance** must appear with the correct amount, receiver
   and time. If it does not, stay on `manual` or `assisted`.
4. Repeat with a wrong amount and confirm that it is reported as different.
5. Repeat for each way buyers may pay you (transfer, QR code, merchant payment).

Switch to `automatic` only when all of these succeed, and watch the first real
payments.

## Scheduler

Buyers' submissions trigger a check, but money often appears later. Call this
about once a minute with any scheduler that can send a header:

```bash
curl --fail --silent --show-error \
  -H "Authorization: Bearer $CRON_SECRET" \
  https://your-site.example/api/jobs/payments
```

`GET` and `POST` behave the same. `CRON_SECRET` needs at least 32 characters.

| Status | Meaning |
| --- | --- |
| 200 | Ran (in `manual` mode it does nothing) |
| 401 | Wrong or missing secret |
| 503 | `CRON_SECRET` is not set |
| 502 | Binance could not be read, or a payment failed to check |
| 500 | The check did not run |

Alert on repeated failures. One check covers the 100 newest pending payments, so
decide or reject old ones.

## Adding another provider

Implement `PaymentProvider` (`providers/types.ts`): report money received, with
exact decimal amounts and the receiving account. Order logic does not change. A
new migration must add the provider's name to the checks on `payment_methods`,
`provider_transactions`, `record_provider_transaction` and
`provider_sync_state`, and the configuration and runner must create the adapter.
