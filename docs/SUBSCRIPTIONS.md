# AI service subscriptions

Buyers can subscribe to three services that Academic Tools Hub runs itself: an AI assistant, a grammar
and editing tool, and a design helper. Academic Tools Hub calls an AI provider's API with a key it pays for.
**No third-party account is shared or resold.** Selling shared logins to other companies' products
breaks their terms and is not supported here.

## What a buyer gets

- A **bundle** unlocks every service in it. A **single plan** unlocks one.
- Each plan gives a number of messages per service for a number of days.
- Chats are private to the buyer. Each message is **deleted 24 hours after it is written**, by a
  scheduled job and also hidden from the page the moment it expires. A buyer can delete a chat at
  once. Only counts of messages used are kept, so quotas survive.
- Buyers are told this on the services page, in the terms and in the privacy policy.

## How it is paid

Plans are bought with **website credit**. The purchase is a `subscription_spend` credit entry, posted
to the journal as a `subscription_sale` (credit owed to the buyer falls, sales rise), so the books
still balance and `admin_ledger_check` still covers it. Credit is added on the buyer's **Add credit**
page: the buyer sends money, then submits the transaction ID. The administrator confirms it under
**Top-ups** (see `docs/TOPUPS.md`). There is no separate card or Binance flow for subscriptions.

- Pressing Subscribe twice buys once (the request id makes a repeat return the first purchase).
- Two purchases at the same moment cannot spend the same credit.
- A buyer cannot buy a plan they still hold, except in its last three days.
- A subscription keeps the price, length and quotas it was bought with. Changing a plan later only
  affects new purchases.
- The administrator can **grant** a subscription (price 0, a reason is required, no sale recorded)
  and **cancel** one (a reason is required). Cancelling stops access and moves no money: record any
  refund as a credit adjustment under Finance.

## Setting it up

1. Create an account with a provider whose terms let you offer the service to your customers, and
   check their usage rules. Set `ANTHROPIC_API_KEY` and/or `OPENAI_API_KEY` on the web service and
   redeploy. Never commit them.
2. Open **Admin > AI services**. For each service choose the provider, enter the model name exactly as
   the provider documents it, check the instructions, and switch the service on. The page refuses to
   switch on a service whose provider key is missing.
3. Create plans on the same page: a bundle and one single plan per service is a sensible start.
4. **Send a test message** from a buyer account (grant yourself a short subscription under
   Subscriptions). The provider requests are written from the providers' public documentation and
   have not been run against the live services from this code base. Do this before real buyers.
5. Check **System health** shows "Deleting AI chats after 24 hours" as healthy.

## What the administrator can and cannot see

Administrators see subscriptions, messages **counts** and provider errors. They cannot read chats:
no page or function returns chat text to anyone but its owner, and the tables cannot be queried
directly by any application role.

## Limits of this phase

- Text only. There is no file upload to the AI services.
- Answers arrive as one reply after the provider finishes (up to about a minute), not streamed.
- A buyer can send one message at a time and at most six a minute; at most 20 new chats a day per
  service.
- Provider cost is an **estimate**: token counts come from the provider's replies and you enter the
  provider's price per million tokens on **Subscriptions**. Messages without a token count make it an
  understatement, and the page says so. "Sales" on Finance includes subscription sales, so margin
  shown there does not subtract what you pay the provider. Check the estimate against the provider's
  own bill.
- A buyer whose plan ends within three days gets one reminder (in the site and by email).
- Grammarly, Canva and Turnitin are not integrated. A design or grammar product from a company
  that offers a reseller or partner API can be added as a new provider adapter once you have the
  agreement; until then those needs are served by the editor and design helper above, and similarity
  checks by the existing checker orders.
- The provider receives the text a buyer sends. Choose a provider and plan whose data terms suit
  you, and have the privacy policy reviewed.
- "Deleted after 24 hours" covers our database only. Database backups keep a copy until they expire,
  and the provider keeps the text under its own terms. The privacy page says so.
- Chats are deleted by the scheduler. If the scheduler stops, expired messages are still hidden from
  buyers immediately but are removed only when it runs again.
