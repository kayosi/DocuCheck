# Work pool, booking and deadlines

How a released order reaches a checker, what happens when time runs out, and what
the administrator has to do.

> **Report upload and delivery are not built yet.** Every booked job therefore
> ends as a missed upload time, and every released order ends cancelled with
> website credit. Booking starts **paused**. Open it only for testing, with test
> accounts.

## Before a job can be booked

| Needed | Where |
| --- | --- |
| Order released by a confirmed payment, spent credit or approved pay later | automatic; **Payments** |
| Booking open | **Orders**, administrator |
| Document recorded as passing a security scan | **Orders** > the order |
| Checker approved, not suspended, with a delivery time and an approved rate for that check | **Sellers** |

## The pool

**Open files** shows a checker each job they may take now: order number, check
type, required uploads, their earnings, the buyer's deadline and a countdown. It
shows nothing about the buyer, the price, or the file (not even its name).

A job is listed only if all of these hold:

- The order is **Waiting for a checker** and released.
- Every document on it has passed scanning.
- At least 10 minutes remain: 5 to do the work and 5 kept free before the buyer's
  deadline.
- The checker has an approved rate for the check type.
- The checker did not place the order and has never held it. A job that was taken
  back goes to somebody else, even after a release by the administrator.

The pool is empty, with the reason shown, while booking is paused, the checker
has no delivery time or approved rate, or they hold two jobs. A suspended checker
cannot open it.

## Booking

1. The checker chooses **Book** and confirms how long they need. Their usual
   delivery time is preselected. The time must be at least 5 minutes and end at
   least 5 minutes before the buyer's deadline.
2. `book_order` checks everything again, assigns the order, records the booking
   time, upload time and agreed rate, and notifies the checker and the buyer.
3. The job page shows the countdown and the download.

The booking is refused, and nothing changes, if someone else took the job, the
checker's approved rate changed since the page loaded, or any rule above no
longer holds. Someone who may not have a job is told only that it is no longer
available to them.

### Simultaneous requests

`book_order` locks, in order, the checker's record, the booking setting and the
order. A second checker waits for the order lock and then finds it taken. One
checker booking several jobs at once is handled one at a time, so the limit of two
holds. A unique index allows one open assignment per order even if code is wrong.

Any new function that changes an assignment must lock the checker's
`seller_profiles` row first, then the order, then money.

## The document

While a checker holds a job and is on time, the job page offers a download. Each
request is checked again and answers with a link that lasts 60 seconds, naming the
file after the order. Access ends the moment the upload time passes, the job is
released or the checker is suspended. A copy already downloaded cannot be taken
back.

## When time runs out

| Situation | Result |
| --- | --- |
| Upload time passes, buyer's deadline has not | Miss recorded; job taken back; order reopens with the same deadline; buyer and checker notified |
| Upload time and buyer's deadline have both passed | Miss recorded; order cancelled; full value credited |
| Nobody holds the order at the buyer's deadline | Order cancelled; full value credited (unpaid pay-later amounts are removed) |
| A payment is still pending at the deadline | Not cancelled. A late job is taken back; the order waits for you to decide the payment, then the next run cancels it |
| Unpaid order passes its deadline | Cancelled by the `unpaid_orders` job; nothing is owed |
| Too little time left to book, deadline not yet passed | Stays open until the deadline |

### Suspension for missed uploads

Three missed upload times on one Kenyan calendar day (the day the upload was due)
suspend the checker. Their other open jobs are taken back, and you are notified.
Reinstating them does not erase the misses: another miss due on the same day
suspends them again.

Suspending a checker by hand also takes back their open jobs. Those already late
are recorded as missed; the rest are not.

### Releasing a checker

**Orders** > the order > **Release checker** returns it to the pool without
counting a miss. Give a reason; it goes to the audit log. It is refused once the
upload time has passed.

## Scheduler

Deadlines are applied by `GET` or `POST /api/jobs/deadlines`. Call it about once
a minute from any scheduler that can send a header:

```bash
curl --fail-with-body \
  -H "Authorization: Bearer $CRON_SECRET" \
  https://your-domain.example/api/jobs/deadlines
```

`CRON_SECRET` (at least 32 characters) is the same value the
[payment job](PAYMENTS.md#scheduler) uses. The reply holds counts only.

| Reply | Meaning |
| --- | --- |
| 200 | Ran |
| 401 | Wrong or missing secret |
| 502 | Some orders failed; see the server log |
| 500 | Could not run |
| 503 | `CRON_SECRET` is not set |

Set your scheduler to alert you on any status other than 200. One run handles up
to 200 orders. Running it twice, or from two places, is safe.

Opening a checker's overview, pool or job pages, or the administrator's overview,
order or checker pages, applies deadlines too. That is a fallback, not a
replacement: with nobody online, nothing happens. **Orders** warns when the
scheduled job has not run for five minutes.

## Scanning documents by hand

No malware scanner is connected, so a person must record a result for every file
before it can be booked. **The marketplace cannot run unattended until a scanner
is connected.**

1. Open the order and download the document.
2. Scan it with an up-to-date scanner on a computer you trust, before opening it.
   Do not send buyer files to public multi-scanner websites: they may share what
   they receive.
3. Choose the result and note the scanner used.

The result is final. A file recorded as infected is never offered to checkers and
can no longer be downloaded; cancel the order. If there is nothing else to do, the
deadline job cancels it.

## Watching orders

**Orders** opens on **Needs attention**: unscanned or infected files, payments
waiting, work not yet processed, orders nobody can take, and orders with under 30
minutes left and no checker. Other views list orders waiting, being checked,
unpaid and recent. It reloads every 30 seconds and shows up to 500 open orders.

## Notifications

Booking, reopening, release, cancellation and suspension messages appear under
**Notifications**. They are **in-app only**: no email or Telegram message is sent
yet. All of them are created by `private.notify`, where delivery can be added.
