# Assumptions and open items

The **Document Checking Website Guide** was not available when Phases 1 and 2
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
| Check type changes | Their code and required uploads cannot change; retire one and add another. |

## How this was verified

- Migrations applied with Supabase CLI 3.4.0, as an upgrade of a Phase 1 database
  holding data, and by the test suite, on local PostgreSQL 16 with a stand-in for
  Supabase's own objects.
- Account and seller workflows were exercised in a browser at phone, tablet and
  desktop widths against a temporary stand-in for the Supabase APIs.
- **Not verified against a real Supabase project:** authentication emails, SMS
  codes, session revocation, the REST and function APIs, storage, and applying
  migrations with the hosted database role. Do this first, on a project with no
  real data.
- The security review was done by the author, not independently.

## Not built yet

Ordering, uploads, payments, buyer prices, work pool, booking, delivery, chat,
claims, payouts, notifications (including telling applicants about decisions),
automatic suspension after missed deadlines, seller performance figures,
background jobs, legal pages and backups. Email address changes and account
deletion are not offered. No payment, scanning, Telegram or email integration
exists beyond Supabase Auth.
