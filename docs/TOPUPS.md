# Adding website credit

A buyer who has sent money opens **Add credit**, sees the receiving accounts you set under
payment methods, and submits the currency, amount and transaction ID. Nothing is credited from
that claim.

## What the administrator does (Top-ups)

Each waiting request shows the buyer, what they said, and whether a payment record with that
transaction ID exists.

- **Record found, not used:** compare it with your payment account (ID, amount, currency,
  receiving account, time, and the payer against the buyer), then **Add credit from this record**.
  A reason is required. Credit is worth what the **record** is worth at the rate quoted, not what
  the buyer typed.
- **No record:** if you can see the money in the payment account, **Record the receipt I can see**
  enters it as a manual receipt and credits it in one step.
- **Reject** with a reason. The buyer sees the reason and may submit again; the ID is freed.

## Protections

- A transaction ID can be used once, in any letter case, across orders, credit and requests.
- A buyer can have three waiting requests and eight a day.
- Two administrators deciding at once cannot credit twice (the request row is locked).
- Decisions, receipts and credit are audited and the ledger stays balanced.
- A screenshot is not accepted as proof. There is no upload on this page.

## Not verified

Automatic confirmation from Binance is not built here. Credit from a Binance payment relies on
the administrator's check or on a payment record from a provider adapter that has been tested
against the real service.
