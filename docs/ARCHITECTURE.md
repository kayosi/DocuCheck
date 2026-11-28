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

Later workflows must follow this pattern:

1. A server action or route handler, with input validated by a Zod schema
   (`runFormAction`).
2. `requireRole(...)` plus an ownership check for the specific record.
3. The change itself. Multi-step changes must be a single PostgreSQL function
   called by the service role, so they happen in one transaction.
4. Inside that transaction, set `app.actor_id` and, for status changes,
   `app.status_reason`, so history and audit rows record who and why.

The service-role client (`lib/supabase/admin.ts`) bypasses row level security.
Today it is used only to write audit entries.

## Errors and logs

- Throw `AppError` for expected failures; only its public message is shown.
- `unwrap` and `unwrapCount` convert database failures into safe errors.
- `logger` writes JSON lines and redacts keys that look like credentials or
  personal data. Do not put such values in message strings.

## Authentication

- Supabase Auth with email and password, email confirmation and reset.
- Session cookies are `HttpOnly`, `SameSite=Lax` and `Secure` in production.
  There is no browser Supabase client. Adding one (for live chat, for example)
  means revisiting this choice.
- Changing a password requires a signed, ten-minute cookie that is issued only
  after following a reset link.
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
