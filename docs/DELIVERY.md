# Report delivery, disputes, chat and messages

How a checker's reports reach the buyer, what happens when the buyer reports a
problem, and how email and Telegram messages are sent.

## Delivery

1. The checker uploads each required file in its own field: AI report and
   plagiarism report (PDF, up to 25 MB), screenshot (PNG or JPEG, up to 10 MB).
   The server checks the stored bytes, never what the browser said, and the files
   go to a private bucket.
2. **Submit reports** needs every required file. The database refuses a missing
   file, two identical files, a file that is the buyer's own document, and a file
   already used for another order (recorded and reported to you).
3. Each file must pass a malware scan. Until it does the buyer sees nothing and the
   job shows "Waiting for security check". The checker is **not** counted late
   because of this wait. An infected file returns the whole submission to the
   checker.
4. When every file is clean the order becomes **Delivered**, the buyer is told in
   the app and by email, and a 30 minute problem window opens. Downloads are
   checked on every request and redirect to a link that lasts 60 seconds.
5. If the window closes with no open problem, the order **completes** and the
   checker's earning is recorded (payable), whether or not the buyer has paid.

If the reports are submitted on time but have not passed scanning when the buyer's
deadline arrives, the order is cancelled with full website credit and a case is
opened for you, so that you can decide whether the checker should still be paid
(there is no automatic compensation). Scan files promptly under **Scans**.

## Problems and claims

| Reported | Who | When | What happens |
| --- | --- | --- | --- |
| Missing, incorrect or unclear report | Buyer, from the order | Within 30 minutes of delivery | The checker has 30 minutes to send corrected files or disagree. |
| Suspected fake or edited report | Buyer | Within 30 days of delivery | Serious. You are told at once, the checker is suspended and the earning is held. |
| Leaked or wrongly shared document | Buyer | Any time after assignment | As above. |
| Payment problem, cash refund request | Buyer, from **Get help** | Any time | Serious. Straight to you. |
| Mismatched, duplicated or unclaimed payment; payment waiting over 30 minutes; payment checking failing; reports not cleared in time; failing email or Telegram; unexpected server errors | The system | Automatically | A case is opened for you (one per cause; server errors at most hourly). |

The checker's answer: **correct** (upload at least one different file and send
it, which restarts a 30 minute window for the buyer to accept or reject the
correction) or **disagree** (serious: you decide). A checker who does not answer in
30 minutes is treated as not answering: the claim goes to you as serious. One
correction round only, then you decide.

You decide each claim under **Claims**: reject, refund as website credit (while the
order is not yet completed), uphold without refund (a completed order; an unpaid
earning is voided), send back for another correction, or close a payment or system
case. The note you write is shown to the buyer and the checker, and recorded.
Refunds of money already paid out in cash are still recorded by hand under
**Finance**.

Suspension for a fake report or leak is **never lifted automatically**, because a
buyer could abuse that. Reinstate the checker yourself from **Sellers**.

## Chat

A conversation opens when a checker books an order. Only the buyer, the checker
who holds it and administrators can read it. Each side sees the other only as
"Buyer" or "Checker". Messages containing an email address, link, phone number
(including spelled-out numbers and separators) or social media name are blocked
and recorded; three blocks in a day alert you. Messages asking to move to WhatsApp
and similar are delivered but flagged for review. Attachments (PDF, Word, PNG,
JPEG, 10 MB) are only shared after a clean scan. File contents are not inspected,
and filtering can be defeated by a determined person: it is a deterrent. Opening a
conversation as administrator is written to the audit log. Chat is read-only once
the order is completed, unless a problem is open.

## Messages to your email and Telegram

Notifications that matter outside the app wait in a queue and are sent by
`/api/jobs/notifications` (schedule it every minute, like the other jobs) and
immediately after serious events. Failed messages retry with growing delays; after
three failures a case is opened using the other channel. Buyers get email only.
Telegram goes to the administrator only.

Set in the server environment (see `.env.example`): `EMAIL_PROVIDER=resend`,
`RESEND_API_KEY`, `EMAIL_FROM`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_ADMIN_CHAT_ID`.

> **Not verified against the live services.** The Resend and Telegram adapters
> were written from their public documentation and exercised only against a local
> stand-in. Test them with your own accounts before relying on them: send yourself
> a delivery email and trigger a test claim.

## Malware scanning

No scanner is connected. Every document, report and chat attachment waits for you
to scan it by hand under **Scans** (download, scan on a safe computer, record the
result). This blocks unattended operation: orders only move when you scan. To
remove that limit, implement `MalwareScanner` in
`src/features/documents/scanner.ts` for a service whose terms allow it; reports and
chat files use the same adapter.
