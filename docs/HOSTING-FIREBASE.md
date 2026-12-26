# Hosting Academic Tools Hub on Firebase

> **New to Google Cloud?** Follow `FIREBASE_STEP_BY_STEP.md` instead. It starts from creating the
> Google account and shows where every key comes from. This page is the shorter reference.

This guide has two parts.

- **Part A: host the app on Firebase today.** The data still lives in Supabase until the
  migration finishes (see `FIREBASE_MIGRATION_PLAN.md`). The site runs on Firebase App Hosting
  and the scheduler on Cloud Scheduler. You can do this now and drop Render.
- **Part B: finish the Firebase setup.** Firestore, Authentication, Cloud Storage and the
  emulator tests. Do this part when Phase 12 onwards is delivered, and the tests in B.5 first.

I could not run Firebase commands where this was written. The commands follow Firebase's
documented tools. If one is refused or has changed, run it with `--help`, or use the matching
page in the Firebase console, and tell me what it said.

## What you need

- A Google account and a Firebase project on the **Blaze (pay as you go)** plan. App Hosting,
  Cloud Storage and Cloud Scheduler need it. Set a budget alert (B.7) before you go live.
- Node 22, the repository on GitHub, and the Firebase CLI installed **globally**:
  `npm i -g firebase-tools`. It is deliberately not a project dependency: it brings in packages
  with known security advisories that the site itself should not carry.
- The Google Cloud CLI (`gcloud`) for the scheduler, secrets and backups.
- For the emulator tests only: Java 21 or newer.

## Part A: host on Firebase now

> **Known risk: sign-in may not work on App Hosting.** The site's sign-in relies on cookies.
> People running Next.js on Firebase App Hosting report that it can strip `Set-Cookie`
> headers, so the browser never receives the sign-in cookie; Firebase has said it was fixed, and
> later reports say it still fails
> ([report](https://github.com/awinogrodzki/next-firebase-auth-edge/issues/188)).
> I could not test it here. **Do A.1 to A.4, then sign in on the default `*.hosted.app` address
> before you move your domain or switch anything off.** If you cannot stay signed in, use
> **A.7 (Cloud Run)** or stay on Render. Do not move your real domain until sign-in works.

For now the data still lives in Supabase while the move to Firestore is built phase by phase (docs/FIREBASE_MIGRATION_PLAN.md). The site runs on Google's infrastructure and the scheduler on
Cloud Scheduler. You can do this now and drop Render once sign-in is proven.

### A.1 Create the project

1. Open console.firebase.google.com, **Add project**, and choose a name. Note the **project ID**.
2. Upgrade it to Blaze under **Usage and billing**.
3. On your computer: `firebase login`, then in the project folder
   `cp .firebaserc.example .firebaserc` and put your project ID in it.

### A.2 Fill in `apphosting.yaml`

Replace every `REPLACE-WITH-...` value:
- `NEXT_PUBLIC_APP_URL`: your site's final address, for example `https://hub.example.com`.
- `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: from your Supabase
  project. These two are public and safe to commit.
- `FIREBASE_PROJECT_ID` and `FIREBASE_STORAGE_BUCKET`: from your Firebase project.

Do **not** put a secret in this file.

### A.3 Store the secrets

Each command asks you to paste the value and offers to let the backend read it:

```
firebase apphosting:secrets:set supabase-secret-key
firebase apphosting:secrets:set cron-secret
firebase apphosting:secrets:set auth-cookie-secret
```

- `supabase-secret-key`: Supabase secret key (`sb_secret_...`). Never the publishable one.
- `cron-secret` and `auth-cookie-secret`: any random text of at least 32 characters, different
  from each other. Generate with `openssl rand -base64 36`. Keep a copy of `cron-secret`; the
  scheduler needs it in A.5.
- Optional AI keys: `firebase apphosting:secrets:set anthropic-api-key` (and `openai-api-key`),
  then add matching `secret:` entries to `apphosting.yaml` for `ANTHROPIC_API_KEY` and
  `OPENAI_API_KEY`.

### A.4 Create the backend and deploy

1. In the console open **App Hosting**, **Get started**, and connect your GitHub repository.
2. Choose the live branch (`main`), the root directory `/`, and a region.
   The region cannot be changed later.
3. Name the backend `academic-tools-hub` (it matches `firebase.json`).
4. Every push to the live branch now builds and rolls out. Watch the first rollout under
   **App Hosting, Rollouts**. A build error is shown there; the usual cause is a missing
   variable or secret.
5. Open the site address App Hosting gives you and sign in.

Add your own domain under **App Hosting, Settings, Domains** and follow the DNS records it
shows. Update `NEXT_PUBLIC_APP_URL` to match and push.

### A.5 Run the scheduler on Cloud Scheduler

The site must call `/api/jobs/run` every minute. This replaces the Render cron job.

```
gcloud services enable cloudscheduler.googleapis.com --project YOUR_PROJECT_ID
gcloud scheduler jobs create http hub-scheduler \
  --project YOUR_PROJECT_ID --location YOUR_REGION \
  --schedule "* * * * *" --time-zone "Africa/Nairobi" \
  --uri "https://YOUR-DOMAIN/api/jobs/run" --http-method POST \
  --headers "Authorization=Bearer YOUR_CRON_SECRET" \
  --attempt-deadline 60s
```

Check it under **Cloud Scheduler** (a green tick on the last run), then open **System health**
in the admin screens: every job should show a recent run. If Cloud Scheduler shows 401, the
secret in the header does not match `cron-secret`; if it shows 5xx, read the App Hosting logs.
`minInstances: 1` in `apphosting.yaml` keeps one instance awake so the first call of the day is
not slow.

Add an uptime monitor (for example UptimeRobot) on the home page as well.

### A.6 Supabase settings that still matter in Part A

- Authentication, URL Configuration: add your new site address to **Site URL** and redirect
  URLs, or sign-in emails will link to the old address.
- Authentication, SMTP: set a real email sender. The built-in one is limited and often not
  delivered.

### A.7 Fallback: run the same site on Cloud Run

Cloud Run is the service App Hosting runs on, without the layer that strips cookies. It is in
the same Google Cloud project and the same billing.

```
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  --project YOUR_PROJECT_ID
gcloud run deploy academic-tools-hub --source . --project YOUR_PROJECT_ID --region YOUR_REGION \
  --allow-unauthenticated --min-instances 1 --memory 1Gi \
  --set-env-vars "NEXT_PUBLIC_APP_URL=https://YOUR-DOMAIN,NEXT_PUBLIC_SUPABASE_URL=...,NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=...,BINANCE_PAY_VERIFICATION=manual,DOCUMENT_RETENTION_DAYS=90" \
  --set-secrets "SUPABASE_SECRET_KEY=supabase-secret-key:latest,CRON_SECRET=cron-secret:latest,AUTH_COOKIE_SECRET=auth-cookie-secret:latest"
```

`--allow-unauthenticated` only means the web needs no Google login to reach the site; the site
has its own sign-in. Create the three secrets first in Secret Manager
(`gcloud secrets create NAME --data-file=-`). Then map your domain in the Cloud Run console
(**Manage custom domains**), and do A.5 with the Cloud Run address. This route uses a standard
buildpack build of `npm run build` and `npm start`; I have not run it, so read the build log
if it fails.

## Part B: the full Firebase setup (not needed now)

**You chose to keep the data in Supabase, so skip Part B.** It applies only if the data later
moves to Firebase (see `FIREBASE_MIGRATION_PLAN.md`). Do this when the phases that use these services are delivered. You can prepare it earlier.

### B.1 Firestore

1. Console, **Firestore Database**, **Create database**, **Native mode**, production rules.
2. Choose the location carefully: it cannot be changed. Pick the closest to your users that the
   list offers (Johannesburg, `africa-south1`, if shown; otherwise a Europe region).
3. Deploy the rules and indexes in this repository:

```
firebase deploy --only firestore:rules,firestore:indexes,storage
```

The rules deny all browser access. That is intentional; see `FIREBASE_DATA_MODEL.md`.

### B.2 Authentication

1. Console, **Authentication, Get started, Sign-in method**: enable **Email/Password** and
   **Phone**.
2. **Settings, Authorized domains**: add your domain.
3. Phone sign-in sends SMS and is billed per message beyond the free allowance. Set
   **SMS region policy** to allow only the countries you serve (Kenya, for example) to limit
   abuse.
4. Enable **email enumeration protection** and consider **multi-factor authentication** for
   administrators.

### B.3 Cloud Storage (documents and reports)

1. Console, **Storage, Get started**. Use the same location as Firestore.
2. The rules in `storage.rules` deny all browser access. The server uploads, and gives out
   expiring signed links after checking who is asking.
3. Give uploaded files a retention setting that matches `DOCUMENT_RETENTION_DAYS` (a bucket
   lifecycle rule) as a second line of defence behind the scheduler's clean-up.

### B.4 Make yourself the administrator

1. Sign up on the site with your email.
2. On your computer:

```
gcloud auth application-default login
FIREBASE_PROJECT_ID=your-project-id node scripts/firebase-make-admin.mjs you@example.com
```

3. Sign out and in again so the new role is in your session.

### B.5 Run the emulator tests (required before going live)

The financial rules were proven here only against an in-memory stand-in. The same test suite
must pass against the real Firestore emulator:

```
npm ci
npm run test:emulator
```

All tests must pass. This checks transactions under contention, unique transaction IDs,
the credit ledger staying balanced, and that the rules deny browsers. If any test fails,
send me the output; do not go live.

To click around locally against the emulators: `npm run emulators`, then open
http://127.0.0.1:4000.

### B.6 Backups and recovery

- Turn on **point-in-time recovery** (restore to any minute in the last 7 days) and a
  scheduled backup:

```
gcloud firestore databases update --database='(default)' --enable-pitr --project YOUR_PROJECT_ID
gcloud firestore backups schedules create --database='(default)' \
  --recurrence=daily --retention=14w --project YOUR_PROJECT_ID
```

- Practise a restore into a **new** database once, before you need it:
  `gcloud firestore databases restore ...` (see `gcloud firestore databases restore --help`).
  A backup you have never restored is not yet a backup.
- Cloud Storage: enable **object versioning** and a soft-delete window on the documents bucket.

### B.7 Budget and monitoring

- Console, **Billing, Budgets and alerts**: set a monthly budget with alerts at 50%, 90% and
  100%.
- **Cloud Monitoring**: an alert on App Hosting 5xx errors, and on Cloud Scheduler job failures.
- Firestore bills per read and write. A page that lists many documents on every load will cost
  money; later phases keep lists short and paged.

## Checklist before real money moves

- [ ] `npm run test:emulator` passes on your machine.
- [ ] Rules deployed, and the rules tests pass.
- [ ] You can sign in as buyer, seller and administrator, and each sees only their own screens.
- [ ] Cloud Scheduler job green; System health shows every job running.
- [ ] Backups and PITR on, and one restore practised.
- [ ] Budget alerts set.
- [ ] Email sending works (a real sign-up email arrives).
- [ ] Binance verification is still **manual**: no automatic Binance check has been built or
      tested.
