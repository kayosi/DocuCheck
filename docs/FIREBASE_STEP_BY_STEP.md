# Deploy Academic Tools Hub on Firebase, step by step

Everything runs on Google Firebase: **Firestore** (database), **Cloud Storage** (private files),
**Firebase Authentication** (email and password), **App Hosting** (the website) and **Cloud
Scheduler** (the one-minute clock that runs deadlines, reminders and clean-up). There is no other
backend and no other host.

> **Honest status.** The code is Firebase-only and its logic is tested against an in-memory copy
> of the database. It has **not** yet been run against a real Firebase project. Follow this guide
> on a test project first, click through every screen as buyer, checker and administrator, and
> only then put real customers on it. Part 13 is the checklist.

> **Sign-in cookie on App Hosting.** App Hosting sits behind a cache layer that only passes a
> cookie named `__session`; the site uses that name. If you sign in and are thrown back to the
> sign-in page, use the Cloud Run route in Appendix A.

## Part 1. Create a Google account

You need a Google account to use Firebase. Use an account that **you** control, not an
employee's, because this account owns the hosting and the bills.

1. Go to **accounts.google.com** and choose **Create account**.
2. Choose **For my personal use** (or **For my business**) and fill in your name, a new Gmail
   address and a strong password. Write the password in a password manager.
3. Add a recovery phone number and recovery email. Turn on **2-Step Verification** under
   **Security** in your Google account. This account will be able to spend money, so protect it.

If you already have a Google account you want to use, sign in and skip to Part 2.

## Part 2. Create the Firebase project and switch on billing

1. Go to **console.firebase.google.com** and sign in with that Google account.
2. Click **Create a project** (or **Add project**).
3. **Name** it, for example `academic-tools-hub`. Firebase shows a **project ID** under the name,
   such as `academic-tools-hub-4821`. **Write the project ID down.** It cannot be changed.
4. Google Analytics: choose **off** (you do not need it for this). Click **Create project**.
5. Upgrade to billing: in the left menu click the gear next to **Project Overview**, then
   **Usage and billing**, then **Details & settings**, then **Modify plan**, and choose
   **Blaze (pay as you go)**. Add a payment card. Without Blaze, App Hosting and Cloud
   Scheduler will not work.
6. **Set a budget alert now.** Open **console.cloud.google.com/billing**, choose your billing
   account, then **Budgets & alerts**, **Create budget**. Set a monthly amount you are happy to
   pay (for example 20 US dollars) and keep the default alerts at 50%, 90% and 100%. Alerts only
   email you. They do not stop spending.

## Part 3. Install the tools on your computer

You need these once. On Windows, install **Git for Windows**, which also gives you **Git Bash**.
Use Git Bash for the commands in this guide.

1. **Node.js 22**: nodejs.org, download the **LTS 22** installer. Check: `node -v` shows `v22...`.
2. **Git**: git-scm.com. Check: `git --version`.
3. **Firebase tools**: in Git Bash run `npm install -g firebase-tools`. Check: `firebase --version`.
4. **Google Cloud CLI (`gcloud`)**: search "install gcloud CLI", download the installer for your
   system and accept the defaults. Check: `gcloud --version`.
5. Get the project folder: `git clone https://github.com/kayosi/DocuCheck.git` (your repository),
   then `cd DocuCheck`. (You can rename the repository on GitHub under **Settings**; Firebase follows if you reconnect.)

Sign in to both tools with the Google account from Part 1:

```
firebase login
gcloud auth login
```

A browser window opens each time. Approve it.

Link the folder to your project:

```
cp .firebaserc.example .firebaserc
```

Open `.firebaserc` in a text editor and put your **project ID** where it says so.
Also run: `gcloud config set project YOUR_PROJECT_ID`.

## Part 4. Switch on the Firebase services

In the Firebase console, with your project chosen:

1. **Build, Firestore Database, Create database.** Choose **Production mode** and a region near
   your customers. The region cannot be changed later.
2. **Build, Storage, Get started.** Use the same region. Note the bucket name shown at the top
   (like `YOUR_PROJECT_ID.firebasestorage.app`).
3. **Build, Authentication, Get started, Sign-in method, Email/Password, Enable.** Leave
   "Email link" off.
4. **Project settings (gear), General.** Copy the **Web API key**. It is not secret, but the site
   reads it on the server. This is `FIREBASE_WEB_API_KEY`.

## Part 5. Make your scheduler secret

The Cloud Scheduler job proves who it is with a long random value. In Git Bash:

```
openssl rand -base64 48
```

Save the result in your password manager. This is `CRON_SECRET`.

## Part 6. Fill in `apphosting.yaml`

Open `apphosting.yaml`. Replace every `REPLACE-WITH-...`:

| Line | Put here |
|---|---|
| `NEXT_PUBLIC_APP_URL` | Start with `https://temporary.example`. You change it in Part 8 and Part 11. |
| `FIREBASE_PROJECT_ID` | Your project ID from Part 2 |
| `FIREBASE_STORAGE_BUCKET` | The bucket name from Part 4 |
| `FIREBASE_WEB_API_KEY` | The Web API key from Part 4 |
| `SITE_OPERATOR_NAME` | Your business name. It appears on the terms and privacy pages. |

**Never put a secret in this file.** Only the public values above go here.

## Part 7. Store the secret

```
firebase apphosting:secrets:set cron-secret
```

Paste the value from Part 5 when asked. Answer **Yes** when asked to enable the API or to give
the backend access, and **No** to adding it to `apphosting.yaml` again (it is already there).

## Part 8. Publish the rules, create the backend and publish the site

1. **Publish the database and storage rules and the indexes** (from the project folder):

   ```
   firebase deploy --only firestore:rules,firestore:indexes,storage
   ```

   Indexes take a few minutes to build. In the console, **Firestore, Indexes** must show every
   index as **Enabled** before you rely on the admin lists and the job queue.
2. **Commit your edited `apphosting.yaml`** and push it to GitHub.
3. In the Firebase console open **App Hosting, Get started**. Choose a **region** (it cannot be
   changed), **connect GitHub** and pick the repository. **Root directory** `/`, **live branch**
   `main`, **backend name** `academic-tools-hub`. Click **Finish and deploy**.
4. Watch **App Hosting, Rollouts**. The first build takes several minutes. If it fails, open the
   log: the usual causes are a `REPLACE-WITH-...` value left in `apphosting.yaml` or a secret
   that was not created.
5. Firebase shows your site address, like `academic-tools-hub--YOUR_PROJECT_ID.REGION.hosted.app`.
   Put exactly that address (with `https://`) in `NEXT_PUBLIC_APP_URL`, push, and wait for the
   next rollout.

### 8.1 Let the site sign upload links (required for file uploads)

The site gives the browser a short-lived signed link to upload and download files. Signing
needs the App Hosting service account to be allowed to sign as itself. Run (replace both
`PROJECT_ID` and `PROJECT_NUMBER`; the number is on the Project settings page):

```
gcloud iam service-accounts add-iam-policy-binding \
  firebase-app-hosting-compute@PROJECT_ID.iam.gserviceaccount.com \
  --member="serviceAccount:firebase-app-hosting-compute@PROJECT_ID.iam.gserviceaccount.com" \
  --role="roles/iam.serviceAccountTokenCreator" --project PROJECT_ID
```

If the rollout log or **System health** names a different service account, use that one.

### 8.2 Let the browser upload to your bucket (CORS)

Edit `storage-cors.json` in the project folder: put your real site address(es) in `origin`
(the `*.hosted.app` address now, your own domain later). Then:

```
gcloud storage buckets update gs://YOUR_BUCKET_NAME --cors-file=storage-cors.json
```

### 8.3 Email links

In **Authentication, Templates**, for **Email address verification** and **Password reset**,
click the pencil, **Customize action URL**, and enter `https://YOUR-SITE/auth/confirm`.
Without it Firebase's own plain page opens and the "choose a new password" screen will not be
this site's.

## Part 9. Start the scheduler

The site needs something to call it every minute so deadlines, reminders, payments and clean-up
run even when nobody is online.

1. In **console.cloud.google.com** choose your project and open **Cloud Scheduler** (enable the
   API if asked).
2. **Create job**: name `hub-scheduler`, the same region as your backend (or nearest), frequency
   `* * * * *`, time zone Africa/Nairobi.
3. **Target**: HTTP, URL `https://YOUR-SITE/api/jobs/run`, method POST, header `Authorization`
   = `Bearer ` followed by your `CRON_SECRET`, attempt deadline 60 seconds.
4. **Create**, then **Force run**. The last-run column must show **Success**. **401** means the
   header does not match `cron-secret` (check the word `Bearer` and one space); **5xx**: read the
   App Hosting logs.
5. Sign in as administrator and open **System health**: storage must say it works and every job
   must show a recent run within a few minutes.

Command-line alternative:

```
gcloud scheduler jobs create http hub-scheduler --project PROJECT_ID --location REGION \
  --schedule "* * * * *" --time-zone "Africa/Nairobi" \
  --uri "https://YOUR-SITE/api/jobs/run" --http-method POST \
  --headers "Authorization=Bearer YOUR_CRON_SECRET" --attempt-deadline 60s
```

## Part 10. Get the optional keys

Add these one at a time, and only the ones you need. For each, the pattern is the same:
(1) get the key, (2) store it with `firebase apphosting:secrets:set NAME`, (3) remove the `#`
from its block at the bottom of `apphosting.yaml`, (4) push and wait for the rollout.

### 10.1 Email through Resend (recommended)

Sends notifications to buyers and sellers. Sign-up and password emails are sent by Firebase itself (see 10.5b).
set those up separately in Supabase **Authentication, SMTP Settings** with your sender details.

1. Sign up at **resend.com**.
2. **Domains**, **Add Domain**, type your domain. Resend shows DNS records (SPF and DKIM). Add
   them where you manage your domain's DNS, then click **Verify**. This can take minutes to
   hours.
3. **API Keys**, **Create API Key**, name it `hub`, permission **Sending access**, and your
   domain. **Copy the key now; it is shown once.**
4. Store it: `firebase apphosting:secrets:set resend-api-key`
5. Uncomment the Resend block in `apphosting.yaml`. Set `EMAIL_FROM` to something like
   `Academic Tools Hub <no-reply@yourdomain.com>` using your verified domain.

The Resend connection has not been tested against the live service. After the rollout, trigger
a notification and check that it arrives; look at **System health** for email failures.

### 10.2 Telegram alerts (for you and for checkers)

1. In Telegram search for **@BotFather** and send `/newbot`. Choose a name and a username ending
   in `bot`. BotFather replies with the **bot token** (looks like `123456789:AA...`). This is
   `TELEGRAM_BOT_TOKEN`. Keep it secret.
2. Send any message to your new bot from your own Telegram. Then open this address in a
   browser, replacing `TOKEN`:
   `https://api.telegram.org/botTOKEN/getUpdates`
   Find `"chat":{"id":123456789` in the reply. That number is `TELEGRAM_ADMIN_CHAT_ID`. (A
   group's id is negative; that works too.)
3. Make a random value of at least 16 characters (`openssl rand -hex 16`). This is
   `TELEGRAM_WEBHOOK_SECRET`.
4. Store the two secrets:
   `firebase apphosting:secrets:set telegram-bot-token` and
   `firebase apphosting:secrets:set telegram-webhook-secret`
5. Uncomment the Telegram block in `apphosting.yaml`. Fill `TELEGRAM_ADMIN_CHAT_ID` and
   `TELEGRAM_BOT_USERNAME` (the username without the `@`). Push and wait for the rollout.
6. Tell Telegram where to send replies. Open this in a browser as one line, replacing the three
   parts:
   `https://api.telegram.org/botTOKEN/setWebhook?url=https://YOUR-SITE-ADDRESS/api/telegram/webhook&secret_token=YOUR_WEBHOOK_SECRET`
   You should see `"ok":true`.

The Telegram connection has not been tested live either. Send yourself a test alert and check.

### 10.3 AI services (Claude or ChatGPT answers)

Only needed if you sell AI subscriptions. Use an account whose terms allow you to resell.

- **Claude**: **console.anthropic.com**, add billing credit, **API Keys**, **Create Key**. Store as
  `anthropic-api-key`. This is `ANTHROPIC_API_KEY`.
- **ChatGPT / OpenAI**: **platform.openai.com**, add billing, **API keys**, **Create new secret
  key**. Store as `openai-api-key`. This is `OPENAI_API_KEY`.

Uncomment the matching block, push, then in the site open **Admin, AI services**, choose the
provider and type the model name, and switch the service on. Set a spending limit in the
provider's own dashboard too.

### 10.4 Binance: no key needed

Keep `BINANCE_PAY_VERIFICATION` at `manual`. You confirm each payment yourself from your own
Binance account. Put your Binance Pay ID where buyers should pay under **Admin, Pricing, Payment
methods**.

Do **not** switch to `assisted` or `automatic` on Firebase. Those modes need a Binance key
restricted to a fixed server address, and Firebase App Hosting does not give your site one.
Binance checking has not been tested live in any case.

### 10.5 Phone sign-in

Phone sign-in is not built on Firebase (it needs a browser reCAPTCHA step). People who signed up with only a phone number on the old site cannot sign in on
Firebase; the data import warns you how many there are before you apply it.

### 10.5b Email links (confirm address, reset password)

Firebase sends these emails itself. In the Firebase console open **Authentication, Templates**,
and for **Email address verification** and **Password reset** click the pencil, then
**Customize action URL** and enter `https://YOUR-SITE/auth/confirm`. Do this for each. Without
it, the links open Firebase's own plain page: confirming an address still works there, but the
"choose a new password" page will not be this site's.

### 10.6 Malware scanning

No scanner is connected yet. Until one is, review uploads under **Scans** in the admin area.


## Part 11. Put your own domain on it

1. **App Hosting, your backend, Settings, Domains, Add custom domain.** Enter it (for example
   `hub.yourdomain.com`) and add the DNS records Firebase shows. Wait for **Connected**.
2. Change `NEXT_PUBLIC_APP_URL` in `apphosting.yaml` to the new address, push, wait for the rollout.
3. Update the Cloud Scheduler job URL (Part 9), the Telegram webhook (10.2 step 6), the email
   template action URL (8.3) and the `origin` list in `storage-cors.json` (8.2).
4. Test sign-in again on the new address.

## Part 12. Make yourself the administrator

1. Open the site and **sign up** with your admin email. Confirm it if an email arrives.
2. On your computer run once `gcloud auth application-default login`, then:

```
FIREBASE_PROJECT_ID=YOUR_PROJECT_ID node scripts/firebase-make-admin.mjs you@example.com
```

3. Sign out and sign in again. The admin menu appears. Open **System health**.

## Part 13. Check everything before real customers

Go through this list on the live address, using throw-away accounts:

- [ ] A new buyer can sign up, confirm the email, sign in, reset the password and sign in again.
- [ ] You stay signed in across pages and after closing the tab.
- [ ] A buyer can upload a document (PDF) and place an order.
- [ ] You can record a payment as administrator; a checker account (approved by you) sees the file, books it, uploads reports, and the buyer downloads them.
- [ ] System health: storage working and every job shows a recent run.
- [ ] A notification email arrives (if you set up Resend).
- [ ] Your Binance Pay ID is shown to buyers who pay.
- [ ] Homework help and live chat open and work.
- [ ] Payout, credit and pay-later flows behave (try once each with tiny amounts).

To test the database rules' logic on your own computer first (needs Java 21+):
`npm run test:emulator`.

## Moving data from the old Supabase site (optional, one time)

Only if you already had customers on the old site. Follow `docs/CUTOVER_RUNBOOK.md`. The old site
stays the archive; nothing on Firebase reads from it.

## Troubleshooting

| What you see | Likely cause and fix |
|---|---|
| Rollout fails: "secret not found" or permission denied | Run `firebase apphosting:secrets:set cron-secret` again and answer Yes to granting access, or `firebase apphosting:secrets:grantaccess cron-secret`. |
| Rollout fails during the build with a missing variable | A `REPLACE-WITH-...` value is still in `apphosting.yaml`. Compare with `.env.example`. |
| Site loads, sign-in succeeds, then you are signed out | The cookie problem at the top. Use Appendix A (Cloud Run). |
| Upload fails in the browser with a network error | Bucket CORS (8.2) is missing or lists the wrong address. |
| Upload or download says storage is not set up correctly | The service account cannot sign (8.1), or the bucket name in `apphosting.yaml` is wrong. **System health** shows which. |
| A list page says an index is required | The indexes are still building or were not deployed: `firebase deploy --only firestore:indexes`. |
| Cloud Scheduler shows 401 | The `Authorization` header does not match `cron-secret` exactly. |
| Cloud Scheduler shows 403 or times out | The URL is wrong, or the site is still starting. |
| Password and confirmation emails do not arrive | Check spam; Firebase sends them from its own address. For your own sender, set up a custom domain in **Authentication, Templates**. |
| Links in emails open a plain Firebase page | Set the action URL (8.3). |

## Every setting in one place

| Name | Where it comes from | Secret? | Needed? |
|---|---|---|---|
| `NEXT_PUBLIC_APP_URL` | Your site address | No | Yes |
| `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET` | Firebase project (Parts 2, 4) | No | Yes |
| `FIREBASE_WEB_API_KEY` | Project settings, General (Part 4) | No | Yes |
| `CRON_SECRET` | You make it (Part 5) | **Yes** | Yes |
| `SITE_OPERATOR_NAME` | Your business name | No | Yes, before launch |
| `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_PROVIDER` | Resend (10.1) | Key: **Yes** | Recommended |
| `TELEGRAM_BOT_TOKEN` | @BotFather (10.2) | **Yes** | Recommended |
| `TELEGRAM_WEBHOOK_SECRET` | You make it (10.2) | **Yes** | With Telegram |
| `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_BOT_USERNAME` | Telegram (10.2) | No | With Telegram |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | Provider consoles (10.3) | **Yes** | Only for AI services |
| `BINANCE_PAY_VERIFICATION` | Leave `manual` | No | Yes |
| `DOCUMENT_RETENTION_DAYS` | Days to keep finished files (90) | No | Yes |
| `MIGRATION_ENABLED` | Only during the one-time import | No | No |

**Safety rules:** never paste a secret into chat, email, GitHub or a screenshot. If one leaks,
make a new one, store it again with `firebase apphosting:secrets:set`, push, and delete the old
one.

## Appendix A. Fallback: run the same site on Cloud Run

Cloud Run is what App Hosting runs on, without the layer that limits cookies. Same project and
billing.

```
gcloud services enable run.googleapis.com cloudbuild.googleapis.com artifactregistry.googleapis.com \
  --project YOUR_PROJECT_ID
gcloud run deploy academic-tools-hub --source . --project YOUR_PROJECT_ID --region YOUR_REGION \
  --allow-unauthenticated --min-instances 1 --memory 1Gi \
  --set-env-vars "NEXT_PUBLIC_APP_URL=https://YOUR-DOMAIN,FIREBASE_PROJECT_ID=YOUR_PROJECT_ID,FIREBASE_STORAGE_BUCKET=YOUR_BUCKET,FIREBASE_WEB_API_KEY=YOUR_WEB_API_KEY,SITE_OPERATOR_NAME=YOUR_NAME,BINANCE_PAY_VERIFICATION=manual,DOCUMENT_RETENTION_DAYS=90" \
  --set-secrets "CRON_SECRET=cron-secret:latest"
```

`--allow-unauthenticated` only means the web needs no Google login to reach the site; the site
has its own sign-in. Create the secret first (`gcloud secrets create cron-secret --data-file=-`),
then repeat 8.1 for the Cloud Run service account, map your domain in the Cloud Run console and
do Part 9 with the Cloud Run address. This route has not been run; read the build log if it
fails.
