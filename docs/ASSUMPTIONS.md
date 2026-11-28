# Assumptions and open items

The **Document Checking Website Guide** was not available when Phase 1 was built.
The foundation follows the project instructions. Check these choices against the
guide before Phase 2.

## Product choices to confirm

| Choice | Current behaviour |
| --- | --- |
| Roles | One role per account. A checker who also wants to buy uses a second account. |
| Becoming a checker | Only an account with no orders or credit can become one. |
| Check types | Stored in the database; none are predefined. Each lists its required reports (AI, similarity, screenshot). |
| Deadlines | Buyer prices are set per check type and turnaround time. |
| USDT rounding | Rounded up to 2 decimal places. |
| Payments | The received amount must equal the expected amount exactly; overpayment is a mismatch. |
| File types and size | Documents: PDF or DOCX. Reports: PDF, PNG or JPEG. Maximum 25 MB; payment evidence 10 MB. |
| Order statuses | Awaiting payment, available, assigned, delivered, completed, cancelled. A delivered order can still be cancelled. |
| Time zone | East Africa Time. |
| Phone numbers | International format; local Kenyan numbers are converted. |

## How Phase 1 was verified

- Migrations applied with Supabase CLI 3.4.0 and by the test suite to plain local
  PostgreSQL 16 with a stand-in for Supabase's own objects.
- Sign-in, redirects and dashboards were checked in a browser against a temporary
  stand-in for the Supabase APIs.
- **Not verified against a real Supabase project:** authentication emails, the
  REST API, storage, and applying migrations with the hosted database role.
  Do this first, on a project with no real data.

## Not built yet

Seller application form and review, ordering, uploads, payments, work pool,
booking, delivery, chat, claims, payouts, notifications, background jobs, legal
pages, backups. No payment, scanning, Telegram or email integration exists.
