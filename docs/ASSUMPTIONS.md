# Assumptions and open items

The **Document Checking Website Guide** was not available when Phases 1 to 3
were built. They follow the project instructions. Check these choices against the
guide.

## Product choices to confirm

| Choice | Current behaviour |
| --- | --- |
| Roles | One role per account. A checker who also wants to buy uses a second account. |
| Becoming a checker | Only an account with no orders or credit can become one. |
| Check types | None are predefined; the administrator adds them. Each lists its required reports (AI, similarity, screenshot). |
| Deadlines | Buyer prices are set per check type and turnaround time. |
| USDT rounding | Rounded up to 2 decimal places. |
| Payments | The received amount must equal the expected amount exactly; overpayment is a mismatch. |
| File types and size | Documents: PDF or DOCX. Reports: PDF, PNG or JPEG. Maximum 25 MB; payment evidence 10 MB. |
| Order statuses | Awaiting payment, available, assigned, delivered, completed, cancelled. A delivered order can still be cancelled. |
| Time zone | East Africa Time. |
| Phone numbers | International format; local Kenyan numbers are converted. |
| Applications | The applicant states experience, tools, phone, optional Telegram username, delivery time and rates. To change a pending application, withdraw and send a new one. |
| Application decisions | Rejection needs a reason, shown to the applicant. They may apply again, up to three times a day. |
| Rates | Approved one by one after the application. A proposed change leaves the approved rate in place until decided. The administrator can set a rate directly. |
| Suspension | Reason required and shown to the checker. Reinstatement needs a recorded reason. Assigned orders stay assigned until the order workflow releases them. |
| Phone sign-in | Off until an SMS provider is configured. |
| Deadline | The buyer picks a priced delivery time; the clock starts when the order is placed, not when it is paid. Options run from 30 minutes to 7 days. |
| Orders | One document per order. A new order is **Awaiting payment**. |
| Opening orders | Needs a priced check type, an exchange rate and a payment method. |
| Price changes | A buyer must confirm again if the price or rate changed after the page loaded. Placed orders keep their amounts. |
| Buyer cancellation | Only while awaiting payment with no pending or verified payment and no credit spent. After release, only the system or administrator may cancel. |
| Deadline passed, unpaid | The page tells the buyer not to pay. Automatic cancellation is not built yet. |
| Extra evidence | A buyer may require a screenshot and add up to 500 characters of instructions, which the assigned checker can read. It does not change the price. |
| Evidence files from buyers | Buyers cannot attach supporting files to an order. "Screenshot or supporting-evidence requirements" is read as what the checker must provide. |
| Upload limits | 20 uploads an hour; an upload must become an order within two hours. At most 10 unpaid orders at a time. |
| Rejected files | Wrong or damaged type, password protected PDF or Word file, Word macros. |
| Unscanned files | Accepted and downloadable by their owner; never shown to checkers. |
| Check type changes | Their code and required uploads cannot change; retire one and add another. |

## How this was verified

- Migrations applied with Supabase CLI 3.4.0, as an upgrade of a Phase 2 database
  holding data, and by the test suite, on local PostgreSQL 16 with a stand-in for
  Supabase's own objects.
- Account, seller, pricing, upload and order workflows were exercised in a browser
  at phone, tablet and desktop widths against a temporary stand-in for the
  Supabase APIs, including file storage.
- The signed upload and move behaviour was checked against the published source of
  the Supabase storage server.
- **Not verified against a real Supabase project:** authentication emails, SMS
  codes, session revocation, the REST and function APIs, file upload, move and
  signed download (including cross-origin upload from the browser), and applying
  migrations with the hosted database role. Do this first, on a project with no
  real data.
- The security review was done by the author, not independently.

## Not built yet

Recording and confirming payments, spending credit, pay later, work pool, booking,
delivery, report downloads, chat, claims, payouts, notifications, automatic
cancellation and suspension, seller performance figures, background jobs
(including upload clean-up), a malware scanner, legal pages and backups. The
administrator cannot yet open or download an order's document. Email address
changes and account deletion are not offered. No payment, scanning, Telegram or
email integration exists beyond Supabase Auth.
