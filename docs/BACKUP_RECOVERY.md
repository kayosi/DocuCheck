# Backups and recovery

What must survive a disaster: the database (orders, ledger, earnings, payouts,
audit log, accounts) and private file storage (documents, reports, chat files,
payment evidence). The database is the record of money; protect it first.

## Backups

1. **Supabase automatic backups.** Use a plan with daily backups at minimum.
   For money, enable **point-in-time recovery** so you can restore to the minute
   before a mistake.
2. **Your own off-site copy, weekly at least.** From a trusted machine:

   ```
   pg_dump "$DIRECT_DATABASE_URL" --format=custom --no-owner --file=docucheck-$(date +%F).dump
   ```

   Use the direct connection string from the Supabase dashboard, keep it out of the
   repository, and store the dump encrypted in a different account or provider.
3. **Files.** Supabase backups do not include Storage objects. Copy the `documents`,
   `reports`, `chat` and payment-evidence buckets off-site (for example with the
   S3-compatible endpoint and `rclone`) on a schedule that matches your retention
   setting. Files older than `DOCUMENT_RETENTION_DAYS` are deleted on purpose.
4. **Secrets.** Keep a sealed record of environment values (password manager). A restored
   database is useless without `SUPABASE_SECRET_KEY`, `CRON_SECRET` and provider keys.

## Check that backups work

Every month restore the latest dump into a scratch project and run:

```
select * from public.admin_ledger_check();   -- every row must pass
select count(*) from public.orders;
```

A backup that has never been restored is not a backup.

## Recovery

1. **Stop the scheduler** (disable the cron) and put the site in maintenance so no
   job or user writes during recovery.
2. Restore: point-in-time recovery from the Supabase dashboard to the chosen minute, or
   create a new project and `pg_restore --no-owner --dbname "$NEW_URL" docucheck.dump`.
3. Apply any migrations newer than the backup (`supabase db push`).
4. Run `admin_ledger_check()`. Investigate any failure before reopening. The ledger is
   append-only, so a failing check means the restore is incomplete or wrong.
5. Restore Storage objects from the off-site copy. Reports or documents missing from
   storage show as download failures; the order records remain.
6. Update the environment (new Supabase URL and keys), redeploy, re-register the Telegram
   webhook, then re-enable the scheduler. Jobs are idempotent, so they catch up safely:
   missed deadlines are handled, reminders and notices are not repeated.
7. Compare against the payment provider for the outage window. Payments received during
   the gap are matched by transaction ID when the payment check runs again.
8. Tell affected buyers and checkers what happened. Record the incident.

## What a restore can lose

Anything written after the restore point: orders, payments submitted, chat, payouts
recorded. Reconcile payments and payouts for that window by hand against the provider
and your own payout records.
