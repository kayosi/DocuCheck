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
Today it is used only to write account security audit entries.

## Seller access

| Layer | Effect |
| --- | --- |
| Role | Applicants stay buyers until approved, so every `/seller` page redirects them. |
| `requireActiveChecker` | Jobs and rates also need an approved, unsuspended record. |
| Server actions | Check the role before calling the database. |
| Database functions | Check the caller again, under a row lock. |
| Row level security | A suspended checker cannot read documents or reports. |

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

Buckets are private and have no browser policies. Later phases must check
permission on the server and then issue short-lived signed URLs. Row level
security on `documents` and `reports` controls who can see file records.

## Before launch

- Content Security Policy with script nonces (the current policy is partial).
- File content validation and malware scanning adapter.
- Multi-factor authentication for the administrator inside the app.
- Database backups and a tested recovery procedure.
- Terms of service, privacy policy and refund policy pages.
- Error monitoring and a data retention policy.
