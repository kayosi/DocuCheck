# Backups and recovery

What must survive a disaster: the database (orders, ledger, earnings, payouts, audit log,
accounts) in Firestore, the accounts in Firebase Authentication, and private files in Cloud
Storage (documents, reports, chat files, payment evidence). The ledger is the record of money;
protect it first.

> The commands below use the Google Cloud CLI. They have **not** been run against your project
> from here. Run `gcloud firestore --help` if a flag has changed, and do the restore drill
> below before you take real money.

## Backups

1. **Point-in-time recovery (PITR) for Firestore.** Lets you read or restore the database as it
   was at any minute in the last seven days.
   `gcloud firestore databases update --database='(default)' --enable-pitr --project PROJECT_ID`
2. **Scheduled backups.** A daily backup kept for 14 weeks:
   `gcloud firestore backups schedules create --database='(default)' --recurrence=daily --retention=14w --project PROJECT_ID`
3. **Your own off-site export, weekly at least.** Export to a bucket in a different project or
   account, then keep it encrypted:
   `gcloud firestore export gs://YOUR_BACKUP_BUCKET/$(date +%F) --project PROJECT_ID`
4. **Accounts.** Firebase Authentication users are not in the Firestore export. Export them with
   `firebase auth:export users-$(date +%F).json --format=json --project PROJECT_ID` and store that file
   encrypted: it contains password hashes.
5. **Files.** Cloud Storage objects are not in the Firestore backup. Turn on **object versioning**
   and a **soft-delete** window on the bucket, and copy the bucket to a second bucket or
   account on a schedule that matches your retention setting
   (`gcloud storage rsync -r gs://BUCKET gs://BACKUP_BUCKET`). Files older than
   `DOCUMENT_RETENTION_DAYS` are deleted on purpose.
6. **Secrets.** Keep a sealed record of your settings (password manager): a restored project is
   useless without `CRON_SECRET` and the provider keys.

## Check that backups work

Every month restore the latest backup into a **new, empty database** in a test project
(`gcloud firestore databases restore --source-backup=BACKUP_NAME --destination-database=restore-test`),
point a local copy of the app at it and compare: the number of orders, the buyer credit totals
and the checker earnings on **Finance** against production. A backup that has never been restored
is not a backup.

## Recovery

1. **Stop the scheduler** (pause the Cloud Scheduler job) and put the site in maintenance so no job or
   user writes during recovery.
2. Restore Firestore: from PITR to the chosen minute, or from a scheduled backup, or from your
   own export with `gcloud firestore import`. Restore into a new database, check it, then point
   the site at it (or restore over the original once you are sure).
3. Re-import accounts if Authentication was lost: `firebase auth:import users.json --hash-algo=...`
   (the hash settings are in the export).
4. Restore Storage objects from the second copy. Files missing from storage show as download
   failures; the order records remain.
5. Redeploy if settings changed, re-register the Telegram webhook, then resume the scheduler.
   Jobs are idempotent and catch up safely: missed deadlines are handled, reminders and
   notices are not repeated.
6. Compare against the payment provider for the outage window. Payments received during the
   gap are matched by transaction ID when the payment check runs again.
7. Open **Finance** and **System health** and look for anything odd before reopening booking.
8. Tell affected buyers and checkers what happened. Record the incident.

## What a restore can lose

Anything written after the restore point: orders, payments submitted, chat, payouts recorded.
Reconcile payments and payouts for that window by hand against the provider and your own payout
records.
