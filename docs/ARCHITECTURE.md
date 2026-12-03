# Architecture and security

## Request flow

1. `src/proxy.ts` refreshes the session and redirects signed-out visitors away
   from protected paths. It is a convenience, not the security boundary.
2. Every protected page calls `requireRole(role)`. The layout calls it too, but
   layouts do not re-run on every navigation. A test fails if a page omits it.
3. `getViewer()` verifies the user with Supabase Auth and reads the role from
   `public.profiles`. Token or browser metadata never decides a role.
4. Reads use the user's own Supabase session, so row level security applies.
5. The database enforces invariants even if application code is wrong.

## Writing data

Browsers cannot write business data. A signed-in user may change only their own
name and phone, and mark their own notifications read.

Workflows follow this pattern:

1. A server action or route handler, with input validated by a Zod schema
   (`runFormAction`).
2. `requireRole(...)` for the area.
3. The change itself, as one PostgreSQL function, so it happens in a single
   transaction.
4. A change requested by a person runs through **their own session**. The
   function identifies them with `auth.uid()`, never a parameter, and checks
   their role and ownership itself. It is `security definer`, pins
   `search_path`, revokes the default `PUBLIC` execute right and grants only
   `authenticated`. History and audit rows then record the right person.
5. A change made by the system (background jobs, payment records) runs through
   the service role. Its function sets `app.actor_id` when a person caused it
   and, for status changes, `app.status_reason`.

Errors the functions raise with a `DC` code carry messages that are safe to show.

The service-role client (`lib/supabase/admin.ts`) bypasses row level security.
It is used to write account security audit entries, to reach private file
storage, to record what the server found in an uploaded file and to check
payments. A use made for a person first identifies them and checks ownership.

## Seller access

| Layer | Effect |
| --- | --- |
| Role | Applicants stay buyers until approved, so every `/seller` page redirects them. |
| `requireActiveChecker` | Jobs and rates also need an approved, unsuspended record. |
| Server actions | Check the role before calling the database. |
| Work pool | Served by a database function that returns no buyer, price or file. |
| Database functions | Check the caller again, under a row lock. |
| Row level security | Checkers cannot read document rows; a suspended checker cannot read reports. |
| `seller_job_documents` | Files only for a held job, on time, scanned, with the account active. |

A suspended checker keeps the overview, earnings and account pages. Suspension and
booking lock the same row, so a booking cannot slip past a suspension.

## Errors and logs

- Throw `AppError` for expected failures; only its public message is shown.
- `unwrap` and `unwrapCount` convert database failures into safe errors.
- `logger` writes JSON lines and redacts keys that look like credentials or
  personal data. Do not put such values in message strings.

## Authentication

- Supabase Auth with email and password, email confirmation and reset. Phone
  and password with SMS codes is available behind `PHONE_AUTH_ENABLED`.
- Session cookies are `HttpOnly`, `SameSite=Lax` and `Secure` in production.
  There is no browser Supabase client. Adding one (for live chat, for example)
  means revisiting this choice.
- Resetting a password requires a signed, ten-minute cookie that is issued only
  after following a reset link or entering a texted code.
- Changing a password while signed in requires the current password. Both ways
  sign out other devices and are audited.
- Users can sign out their other devices from the account page.
- Sign-up and reset responses do not reveal whether an address is registered.
- Redirect targets are restricted to same-site paths.
- Sign-in rate limiting relies on Supabase Auth. Because requests come from the
  application server, review those limits before launch.

## Files

Buckets are private and have no browser policies. There are no public file URLs.
Row level security on `documents` and `reports` controls who can see file records;
checkers reach documents only through `seller_job_documents`.

### Upload

1. `startUploadAction` checks the buyer, name, type and size. `register_upload`
   records the owner (20 uploads an hour) and chooses the path
   `incoming/<buyer>/<upload>`.
2. The server issues a signed URL that can create that one object. The browser
   sends the file straight to storage, so it never passes through a server action.
3. `finishUploadAction` loads the upload as its owner, then **moves** the object to
   `vault/<upload>`, which the upload URL cannot write to. A move never replaces
   an existing object.
4. The server reads the stored bytes, checks size and structure, computes the
   SHA-256, runs the scanner and records the result with
   `record_upload_inspection` (service role only). Rejected files are removed.
5. `place_order` turns a verified upload into the order's document in the same
   transaction that creates the order and its charge.

Content checks (`features/documents/inspect.ts`): a PDF must start and end like a
PDF and not be encrypted; a `.docx` must be a Word archive without encryption,
macros, unsafe paths or an extreme unpacked size. These checks are not malware
scanning.

### Download

`/buyer/orders/<order>/documents/<document>` checks the signed-in buyer owns the
document on every request, then redirects to a signed URL that lasts 60 seconds.
Infected files are refused. Anyone holding that URL can use it until it expires.

`/seller/jobs/<order>/documents/<document>` serves only what
`seller_job_documents` returns and names the file after the order.
`/admin/orders/<order>/documents/<document>` lets the administrator fetch a file
to scan it. All three share `features/documents/download.ts`.

### Malware scanning

`features/documents/scanner.ts` is the boundary. The built-in scanner reports
every file as `pending`. Only `clean` documents can be booked and downloaded by
checkers. Meanwhile the administrator can record the result of their own scan
([how](BOOKING.md#scanning-documents-by-hand)). To
connect a scanner, implement `MalwareScanner` and return it from
`getMalwareScanner()`. A scanner that answers later records results with the
`record_document_scan` function; a scanner error records `failed`, which can be
scanned again. Choose a service whose terms allow it to receive private documents.

### Clean-up still needed

A background job should delete objects for uploads that expired without becoming
an order, and any stray object under `incoming/`. They are unreachable by users
but take up space.

## Orders and prices

The browser sends only identifiers: the upload, the price and the exchange rate
the buyer saw. `place_order` reads the amounts itself, refuses a price or rate
that is no longer current, computes USDT in the database and stores a snapshot in
`order_charges`. Submitting twice returns the same order.

## Payments

[Payments](PAYMENTS.md) describes the rules. In code:

| Part | Role |
| --- | --- |
| `features/payments/providers/` | The provider boundary: only reports money received |
| `features/payments/config.ts` | Reads the verification mode; falls back to manual |
| `features/payments/verification.ts` | Fetches records and asks the database to compare them |
| `app/api/jobs/payments` | Scheduler entry point, protected by `CRON_SECRET`, returns counts only |
| Database functions | Compare, record the outcome, settle the order and post the ledger |

A check never changes an order itself. It runs after a buyer submits or rechecks
a payment, from the administrator's button and from the scheduler. It is safe to
run at any time and from several servers: provider calls are throttled in the
database, and each decision locks the order and then the payment.

Screenshots go to the private `payment-evidence` bucket through the same signed
upload, move and inspect steps as documents. Only the administrator can download
one, with a 60-second link. The scanner reports them unscanned until one is
connected, so open them with care.

## Booking and deadlines

[Work pool, booking and deadlines](BOOKING.md) describes the rules. In code:

| Part | Role |
| --- | --- |
| `features/booking/rules.ts` | Display copies of the database's limits and labels |
| `features/booking/deadlines.server.ts` | Finds due orders and processes each in its own transaction |
| `app/api/jobs/deadlines` | Scheduler entry point, protected by `CRON_SECRET`, returns counts only |
| `lib/cron.ts` | Secret check shared by scheduled jobs |
| `components/ui/auto-refresh.tsx` | Reloads shared lists; pauses while hidden or a dialog is open |
| Database functions | Decide eligibility, assign, release, suspend, cancel and notify |

Countdowns are for display. Every rule is judged by the database clock.

## Delivery, claims, chat and messages

[Delivery, disputes and chat](DELIVERY.md) describes the rules. In code:

| Part | Role |
| --- | --- |
| `features/uploads` | Shared inspection of stored bytes: claim, content check, scan, record |
| `features/reports` | Report rules, upload start and finish, the checker's submission screen |
| `features/claims` | Claim forms and actions; each calls one database function |
| `features/chat` | Conversation view, composer, attachment upload |
| `features/outbox` | Email (Resend) and Telegram senders, configuration, immediate dispatch |
| `features/scans` | The administrator's manual scan form for all files |
| `app/api/jobs/notifications` | Sends the queue; `CRON_SECRET` protected |
| `instrumentation.ts` | Reports unexpected server errors as a system case, with no request detail |

Deadlines, completion, claim windows and every state change are decided in
database functions; the application only calls them.

## Before launch

- Content Security Policy with script nonces (the current policy is partial).
- A connected malware scanner, and clean-up of unused uploads.
- The live Binance test in [Payments](PAYMENTS.md), and monitored schedulers.
- Live tests of the Resend and Telegram senders.
- Multi-factor authentication for the administrator inside the app.
- Database backups and a tested recovery procedure.
- Terms of service, privacy policy and refund policy pages.
- Error monitoring and a data retention policy.
