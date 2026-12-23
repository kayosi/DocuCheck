# Homework help

A private request-and-negotiate funnel. Clients send homework; only administrators see it.

## The flow

1. **Client** opens Homework help, then New request: an optional file (PDF, Word, PNG or JPEG, up to 25 MB), notes, a deadline, and optionally what they will pay (KES or USDT).
2. **Administrator** sees it under Admin, Homework help (requests waiting for a reply first). They open the file, then either name a price or accept the client's.
3. **Haggling** happens with price offers in the chat. Either side can name a new price; the other side accepts the latest offer. Accepting fixes the price and moves the request to "Price agreed, waiting for payment".
4. **Payment.** The client sees the payment methods you set under Pricing (for example Binance Pay), pays outside the site, then enters the method and the transaction ID. This proves nothing by itself.
5. **Confirmation.** The administrator checks the money arrived in their own account, then confirms with the method and transaction ID. The confirmation is written to the audit log. One transaction ID can confirm only one request.

Nothing here is verified automatically. No Binance integration is used.

## Privacy and clean-up

- Checkers and other buyers have no access. Every database function checks for an administrator or the owning client.
- Clients cannot read the tables directly.
- A request with **30 days without activity** is cleaned up by the scheduled `housekeeping` job:
  - unpaid: the request, chat and file are deleted;
  - paid: the chat, notes and file are deleted; the amount, method, transaction ID and dates stay, and so does the audit entry.
- Files sent but never attached to a request are removed after a day.

## Setup

Apply `20261222000100_homework_help.sql` (it also creates the private `homework` storage bucket). Nothing else to configure. Payment methods come from the existing Pricing page.

## Not included yet

- Sending the finished work back inside the chat (no admin attachments yet).
- A chat sound or push alert; admins get the usual in-app, email and Telegram alert, at most one every five minutes per request.
