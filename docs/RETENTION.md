# File retention and deletion

| Data | Kept | Removed by |
| --- | --- | --- |
| Documents, reports, chat attachments | `DOCUMENT_RETENTION_DAYS` after the order completes or is cancelled (default 90) | the `retention` job, from private storage |
| Orders, history, ledger, earnings, payments, payouts, audit log | indefinitely (accounting and security records) | never by the application |
| Payment evidence images | with the payment record | not removed by the application; remove by hand if law or a request requires |
| Job-run records | 30 days | `housekeeping` job |
| Telegram link codes | 15 minutes | on use or next code request |

Rules: an order with an open claim is never purged; the value 0 turns deletion off;
values under 7 are refused; each deletion is written to the audit log (`file.purged`);
a purged report is no longer offered for download. Deletion removes the stored file
only; recorded hashes and order history remain so a dispute can still be examined.

The privacy policy states the configured period, so change both together.

A buyer's request to delete their data: the administrator removes the files by setting
retention for that case (`record_file_purged` after deleting the object in Storage) and
explains that financial records must be kept. Account deletion is not built.
