# Assumptions and open items

The **Document Checking Website Guide** was not available when Phases 1 to 5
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
| Suspension | Reason required and shown to the checker. Reinstatement needs a recorded reason. Open jobs are taken back at once; late ones count as missed. |
| Phone sign-in | Off until an SMS provider is configured. |
| Deadline | The buyer picks a priced delivery time; the clock starts when the order is placed, not when it is paid. Options run from 30 minutes to 7 days. |
| Orders | One document per order. A new order is **Awaiting payment**. |
| Opening orders | Needs a priced check type, an exchange rate and a payment method. |
| Price changes | A buyer must confirm again if the price or rate changed after the page loaded. Placed orders keep their amounts. |
| Buyer cancellation | Only while awaiting payment with no pending or verified payment. Credit applied to the order comes back. After release, only the administrator may cancel. |
| Deadline passed, unpaid | The page tells the buyer not to pay, but still accepts the ID of a payment already made. Confirming it cancels the order and credits the buyer. Unpaid orders are not cancelled automatically. |
| Extra evidence | A buyer may require a screenshot and add up to 500 characters of instructions, which the assigned checker can read. It does not change the price. |
| Evidence files from buyers | Buyers cannot attach supporting files to an order. "Screenshot or supporting-evidence requirements" is read as what the checker must provide. |
| Upload limits | 20 uploads an hour; an upload must become an order within two hours. At most 10 unpaid orders at a time. |
| Rejected files | Wrong or damaged type, password protected PDF or Word file, Word macros. |
| Unscanned files | Accepted and downloadable by their owner; never shown to checkers until recorded as clean. |
| Check type changes | Their code and required uploads cannot change; retire one and add another. |
| One payment per order | One pending payment at a time, for the whole amount still owed. Credit may cover part. |
| Payment time | Valid from 5 minutes before the order was placed. Earlier money can only become credit. |
| Changed payment details | Buyers may still report a payment sent to details that were later replaced. |
| Credit value of money | The rate quoted on the order the ID was submitted for, otherwise today's, rounded down. |
| Late cancellation and adjustments | The administrator can cancel any open order, including a delivered one, with full credit. Adjustments are limited to KES 100,000 each. |
| Sales and margin | A sale counts when the checker's earning is recorded. Provider fees and the USDT rounding surplus are not shown in KES. |
| Cash refunds | Taken only from website credit, after the money has been sent. |
| Booking switch | Booking starts paused; the administrator opens and pauses it. |
| Acceptable delivery time | At least 5 minutes, ending at least 5 minutes before the buyer's deadline. Chosen at each booking; the checker's usual time is preselected and must be set. |
| Active jobs | An order counts from booking until it is delivered or taken back. |
| Taken-back orders | Never offered to the same checker again, whatever the reason. |
| Rate at booking | The approved rate the checker saw; if it changed, they must confirm again. Later changes do not affect the job. |
| Missed deadline | Passing the checker's own upload time, even with buyer time left. No grace period, and checkers cannot withdraw. |
| "In one day" | Kenyan calendar day of the missed upload time. The count does not reset on reinstatement. |
| Administrator release | Not counted as a miss; refused once the upload time has passed. |
| Pending payment at the deadline | The order waits for the administrator's decision before it is cancelled. |
| Who learns what | Buyers are not told who the checker is; checkers are not told who the buyer is. |
| Checker access to a finished job | Kept while delivered, ending when the order is completed. |
| Manual scans | The administrator may record a result while no scanner is connected. It is final. |
| Notifications | In-app, plus email (buyers and administrators) and Telegram (administrator only) through a queue. |
| Report files | AI and plagiarism reports are PDFs up to 25 MB; the screenshot is PNG or JPEG up to 10 MB. Each file needs a clean scan before the buyer sees anything. |
| Reports not cleared in time | Submitted on time but unscanned at the buyer's deadline: not a missed deadline, but the order is cancelled with credit and a case is opened. No automatic payment to the checker. |
| Problem windows | 30 minutes for the buyer to report after delivery and 30 minutes for the checker to answer. Fake reports within 30 days and leaks at any time are accepted as serious claims. |
| Corrections | One round. A second dispute, or no answer, goes to you. |
| Suspension for fake report or leak | Immediate, and never lifted automatically. |
| Order completion | Creates the checker's earning (payable, or held if a serious claim is open), even if the buyer has not paid. |
| Chat privacy | Contact details are blocked and recorded; WhatsApp-style requests are flagged. Names are hidden. Administrators may inspect, and it is audited. |

## How this was verified

- Migrations applied with Supabase CLI 3.4.0, as upgrades of Phase 3 and Phase 4
  databases holding data, and by the test suite, on local PostgreSQL 16 with a
  stand-in for Supabase's own objects.
- Account, seller, pricing, upload, order, payment and booking workflows were
  exercised in a browser at phone, tablet and desktop widths against a temporary
  stand-in for the Supabase and Binance APIs, including file storage. Time
  passing was simulated by rewriting timestamps in the test database.
- Simultaneous bookings, and booking against suspension, pausing, cancellation
  and the deadline job, are tested with concurrent database connections.
- The signed upload and move behaviour was checked against the published source of
  the Supabase storage server.
- **Binance has not been tested at all against the live service.** The adapter
  follows the documentation and official connector. See
  [Payments](PAYMENTS.md#test-binance-on-your-own-account).
- **Not verified against a real Supabase project:** authentication emails, SMS
  codes, session revocation, the REST and function APIs, file upload, move and
  signed download (including cross-origin upload from the browser), and applying
  migrations with the hosted database role. Do this first, on a project with no
  real data.
- Report delivery, claims and chat were exercised in a browser (upload, scan,
  delivery, download, problem report, disagreement, decision, completion, chat
  blocking, inspection) and by database tests, against a stand-in for Supabase
  and for the Resend and Telegram APIs. **Resend and Telegram have not been tested
  live.**
- The security review was done by the author, not independently.

## Phase 7 decisions

- Pay later needs one earlier order that was paid for and not cancelled. The
  administrator approves; the limit of five unpaid orders and the one-hour due time
  are fixed in the database (`private.pay_later_limit`, `pay_later_due_minutes`).
- A buyer whose payment has been submitted and is being checked is not suspended
  for lateness: the delay is the check, not the buyer.
- A suspended buyer is restored by the administrator pressing Approve again, which
  is refused while an order is still overdue.
- A payout covers every payable earning of one checker, for the amount the
  administrator saw. A checker's earnings become payable when the order completes,
  whether or not the buyer has paid.
- An order nobody paid for is cancelled at the buyer's deadline. Nothing is
  credited because nothing was received.
- The daily summary is sent once a day after 07:00 Nairobi time and covers the day
  before. Margin is buyer price less checker amount; provider fees are not included.
- Buyer email goes out for order, claim, payment, pay-later and account notices.
  Chat messages are shown on the website only, to avoid mail floods.

## Not built yet

An automatic malware scanner (every file waits for a manual scan, which stops
fully unattended operation); legal pages and database backups; upload clean-up;
email address changes and account deletion; an in-site way for a buyer to ask for
pay later (the administrator approves from the list of repeat buyers). The
scheduled jobs need an outside scheduler (docs/AUTOMATION.md). Apart from Supabase,
the untested Binance adapter and the untested Resend and Telegram senders, no
payment, scanning or messaging integration exists.
