# Host Academic Tools Hub on Firebase: step by step

This guide starts from nothing: no Google account, no Firebase project. It ends with the site
running on Firebase, the scheduler running, and every key in place. Follow the parts in order.

**What this does.** The website runs on **Firebase App Hosting**. The database, sign-in and
file storage stay in **Supabase for now**; you chose to move them to Firebase, which is being built in phases (docs/FIREBASE_MIGRATION_PLAN.md). The scheduler (deadlines, reminders,
clean-up) runs on **Google Cloud Scheduler**. You can keep Render running until the Firebase copy
works, then switch off Render.

**Time:** about 2 to 3 hours the first time. **Cost:** Firebase needs a card on file (Blaze plan).
A small site usually costs little, but one instance always stays awake, which has a monthly
cost. Set the budget alert in Part 2.

> **Read this first: sign-in may fail on Firebase App Hosting.** Some people report that App
> Hosting removes the cookie a Next.js site uses to keep you signed in. This could not be tested
> where this guide was written. In Part 8 you will **test sign-in on Firebase's own address
> before you change your domain**. If you cannot stay signed in, use the Cloud Run route in
> `HOSTING-FIREBASE.md` (A.7) or stay on Render. Nothing is lost by testing first.

Screens and button names change from time to time. If something looks different, look for the
nearest matching word.

---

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
   then `cd DocuCheck`. (The repository name still says DocuCheck. You can rename it on GitHub
   under **Settings**; Render and Firebase will follow if you reconnect.)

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

## Part 4. Get your Supabase keys

The site still stores its data in Supabase, so it needs three values from there.

1. Go to **supabase.com/dashboard** and open your project.
2. Click **Project Settings** (the gear), then **API Keys** (older projects may call this
   **API**).
3. Copy and keep:
   - **Project URL**, like `https://abcdefgh.supabase.co`. This is `NEXT_PUBLIC_SUPABASE_URL`.
   - **Publishable key**, starting `sb_publishable_`. This is
     `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. It is safe to be public. (An older project may show
     an **anon** key instead; that works too.)
   - **Secret key**, starting `sb_secret_`. This is `SUPABASE_SECRET_KEY`. **Treat it like a
     password.** It bypasses all privacy rules. Never paste it in chat, email or code. (Older
     projects call it **service_role**.) If it ever leaks, create a new one and delete the old.
4. Make sure all the database migrations have been run. In Supabase open **SQL Editor** and
   run each file in `supabase/migrations/` in name order, if you have not already. The newest
   files are `20261221000100_support_chat.sql`, `20261221000200_summary_name.sql` and
   `20261222000100_homework_help.sql`. Your site on Render already uses this same database, so
   normally only the newest ones are missing.

## Part 5. Make your own secrets

Two values are not given by any company. You invent them. Each must be **random text of at
least 32 characters**, and they must be **different** from each other.

In Git Bash run this command twice and keep both results:

```
openssl rand -base64 36
```

- First result: `CRON_SECRET`. The scheduler uses it to prove it is allowed to start jobs.
- Second result: `AUTH_COOKIE_SECRET`. The site uses it to sign the password-reset cookie.

Save both in your password manager. If you use the same site on Render, you may reuse the
values you already set there.

## Part 6. Fill in `apphosting.yaml`

Open `apphosting.yaml` in the project folder. Replace every `REPLACE-WITH-...`:

| Line | Put here |
|---|---|
| `NEXT_PUBLIC_APP_URL` | For now, the Firebase address you will see in Part 8. You come back to change it in Part 11. Start with `https://temporary.example`. |
| `NEXT_PUBLIC_SUPABASE_URL` | The Project URL from Part 4 |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | The publishable key from Part 4 |
| `FIREBASE_PROJECT_ID` | Your project ID from Part 2 |
| `FIREBASE_STORAGE_BUCKET` | `YOUR_PROJECT_ID.firebasestorage.app` |
| `SITE_OPERATOR_NAME` | Your business name. It appears on the terms and privacy pages. |

**Never put a secret in this file.** Only the public values above go here.

## Part 7. Store the three secrets safely

Secrets live in Google Secret Manager. In Git Bash, in the project folder, run each command,
paste the value when asked, and press Enter. Answer **Yes** when asked to enable the API or to
give the backend access.

```
firebase apphosting:secrets:set supabase-secret-key
firebase apphosting:secrets:set cron-secret
firebase apphosting:secrets:set auth-cookie-secret
```

- `supabase-secret-key`: the `sb_secret_...` value.
- `cron-secret`: the first random value from Part 5.
- `auth-cookie-secret`: the second random value from Part 5.

If a command asks for a backend or "Add to apphosting.yaml?", the names above are already in
the file. Answer **No** to adding them again.

## Part 8. Create the backend and publish

1. **Commit your edited `apphosting.yaml`** and push it to GitHub (`git add`, `git commit`,
   `git push`). Do not commit `.firebaserc` if it contains anything you do not want public;
   your project ID is not secret, so it is fine.
2. In the Firebase console open **Hosting & Serverless**, then **App Hosting**, then **Get
   started**.
3. Choose a **region**. It cannot be changed later. Pick the closest one offered to your
   customers (for Kenya, a Europe or Africa region if listed).
4. **Connect GitHub** and choose your repository. Allow Firebase to read it.
5. **Root directory**: leave as `/`. **Live branch**: `main`. Leave automatic rollouts on.
6. **Backend name**: type `academic-tools-hub`.
7. Let it create a new **web app**. Click **Finish and deploy**.
8. Watch **App Hosting, Rollouts**. The first build takes several minutes. If it fails, open the
   log. The usual causes are a missing variable or a secret you did not create. Fix, push,
   and it rebuilds.
9. When it succeeds Firebase shows your site address, like
   `academic-tools-hub--YOUR_PROJECT_ID.REGION.hosted.app`. It can take about five minutes to
   start working.

**Test sign-in now (important):**
1. Open that address. Note the page loads.
2. Go back to `apphosting.yaml`, set `NEXT_PUBLIC_APP_URL` to this exact address (with
   `https://`), push, and wait for the new rollout.
3. In Supabase, **Authentication, URL Configuration**: set **Site URL** to this address and add
   `https://THIS-ADDRESS/auth/confirm` under **Redirect URLs**.
4. Sign in with your admin account and click through two or three pages. If you are thrown back
   to the sign-in page, or cannot stay signed in, **stop** and use the Cloud Run route
   (`HOSTING-FIREBASE.md`, A.7) or stay on Render.

## Part 9. Start the scheduler

The site needs something to call it every minute so deadlines, reminders, payments and clean-up
run, even when nobody is online.

1. In the Google Cloud console (**console.cloud.google.com**) make sure your project is chosen
   at the top. Open **Cloud Scheduler**. If asked, click **Enable API**.
2. Click **Create job** and fill in:
   - **Name**: `hub-scheduler`
   - **Region**: the same region as your backend, or the nearest one offered
   - **Frequency**: `* * * * *` (every minute)
   - **Timezone**: Africa/Nairobi
3. Click **Continue**, then:
   - **Target type**: HTTP
   - **URL**: `https://YOUR-SITE-ADDRESS/api/jobs/run`
   - **HTTP method**: POST
   - Open **Show more** and add a header: name `Authorization`, value `Bearer ` followed by your
     `CRON_SECRET` (the word Bearer, a space, then the secret).
   - **Attempt deadline**: 60 seconds
4. **Create**. Click **Force run** on the job. A green **Success** appears in the last-run
   column. If you see **401**, the secret in the header does not match `cron-secret`. If you see
   **5xx**, read the logs under **App Hosting, Logs**.
5. In your site, sign in as admin and open **System health**. Every job should show a recent
   run within a few minutes.

## Part 10. Get the optional keys

Add these one at a time, and only the ones you need. For each, the pattern is the same:
(1) get the key, (2) store it with `firebase apphosting:secrets:set NAME`, (3) remove the `#`
from its block at the bottom of `apphosting.yaml`, (4) push and wait for the rollout.

### 10.1 Email through Resend (recommended)

Sends notifications to buyers and sellers. Sign-up and password emails are sent by Supabase;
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

Phone sign-in is not built on Firebase (it needs a browser reCAPTCHA step). Leave
`PHONE_AUTH_ENABLED` as `"false"`. People who signed up with only a phone number cannot sign in
on Firebase; the data import warns you how many there are before you apply it.

### 10.5b Email links (confirm address, reset password)

Firebase sends these emails itself. In the Firebase console open **Authentication, Templates**,
and for **Email address verification** and **Password reset** click the pencil, then
**Customize action URL** and enter `https://YOUR-SITE/auth/confirm`. Do this for each. Without
it, the links open Firebase's own plain page: confirming an address still works there, but the
"choose a new password" page will not be this site's.

### 10.6 Malware scanning

No scanner is connected yet. Until one is, review uploads under **Scans** in the admin area.

## Part 11. Put your own domain on it

1. In **App Hosting**, open your backend, **Settings**, **Domains**, **Add custom domain**.
2. Enter the domain, for example `hub.yourdomain.com`. Firebase shows DNS records (an `A` or
   `CNAME`, and a `TXT` for proof). Add them where you manage your domain's DNS.
3. Wait until the domain shows **Connected** (this can take up to a day).
4. Change `NEXT_PUBLIC_APP_URL` in `apphosting.yaml` to `https://hub.yourdomain.com`, push, and
   wait for the rollout.
5. Update the **Cloud Scheduler** job URL (Part 9) and the Telegram webhook (Part 10.2 step 6)
   to the new address.
6. In Supabase **Authentication, URL Configuration**, set **Site URL** to the new address and
   add `https://hub.yourdomain.com/auth/confirm` to **Redirect URLs**.
7. Test sign-in again on the new address.

## Part 12. Make yourself the administrator

1. Open the site and **sign up** with your admin email. Confirm it if an email arrives.
2. In Supabase open **SQL Editor** and run (with your email):

```
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'YOU@example.com');
```

3. Sign out and sign in again. You should now see the admin menu.
4. Open **System health**. File storage should say it is working. If it says the service key is
   wrong, re-check `supabase-secret-key` (Part 7).

## Part 13. Switch off Render (only when everything works)

Go through this list on the Firebase address first:

- [ ] A new buyer can sign up, upload a document and place an order.
- [ ] You stay signed in as admin across pages and after closing the browser tab.
- [ ] System health: storage working and every job shows a recent run.
- [ ] A notification email arrives (if you set up Resend).
- [ ] Your Binance Pay ID is shown to buyers who pay.
- [ ] Homework help and live chat open and work.

Then point your domain only at Firebase, and suspend the Render service and its cron job. Keep
Render suspended, not deleted, for a week as a way back.

## Troubleshooting

| What you see | Likely cause and fix |
|---|---|
| Rollout fails: "secret not found" or permission denied | The secret was not created, or the backend cannot read it. Run `firebase apphosting:secrets:set NAME` again and answer Yes to granting access, or `firebase apphosting:secrets:grantaccess NAME`. |
| Rollout fails during the build with a missing variable | A `REPLACE-WITH-...` value is still in `apphosting.yaml`, or a variable is missing. Compare with `.env.example`. |
| Site loads, sign-in succeeds, then you are signed out | The cookie problem described at the top. Use Cloud Run or stay on Render. |
| "File storage is not set up correctly" on upload | The Supabase secret key is wrong or missing. Fix it, push, and check System health. |
| Cloud Scheduler shows 401 | The `Authorization` header does not match `cron-secret` exactly (including the word `Bearer` and one space). |
| Cloud Scheduler shows 403 or times out | The URL is wrong, or the site is still starting. Check the address and the rollout. |
| Password and confirmation emails do not arrive | That email is sent by Supabase. Set up **Authentication, SMTP Settings** in Supabase. |
| Links in emails go to the old address | Supabase **Site URL** and `NEXT_PUBLIC_APP_URL` still hold the old address. |

## Every key in one place

| Name | Where it comes from | Secret? | Needed? |
|---|---|---|---|
| `NEXT_PUBLIC_APP_URL` | Your site address | No | Yes |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase, Project Settings, API Keys | No | Yes |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase, same page | No | Yes |
| `SUPABASE_SECRET_KEY` | Supabase, same page (`sb_secret_...`) | **Yes** | Yes |
| `CRON_SECRET` | You make it (Part 5) | **Yes** | Yes |
| `AUTH_COOKIE_SECRET` | You make it (Part 5) | **Yes** | Yes |
| `FIREBASE_PROJECT_ID`, `FIREBASE_STORAGE_BUCKET` | Firebase project (Part 2) | No | Yes |
| `SITE_OPERATOR_NAME` | Your business name | No | Yes, before launch |
| `RESEND_API_KEY`, `EMAIL_FROM`, `EMAIL_PROVIDER` | Resend (10.1) | Key: **Yes** | Recommended |
| `TELEGRAM_BOT_TOKEN` | @BotFather (10.2) | **Yes** | Recommended |
| `TELEGRAM_WEBHOOK_SECRET` | You make it (10.2) | **Yes** | With Telegram |
| `TELEGRAM_ADMIN_CHAT_ID`, `TELEGRAM_BOT_USERNAME` | Telegram (10.2) | No | With Telegram |
| `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | Provider consoles (10.3) | **Yes** | Only for AI services |
| `BINANCE_PAY_VERIFICATION` | Leave `manual` | No | Yes |
| `PHONE_AUTH_ENABLED` | Leave `"false"` | No | No |
| `DOCUMENT_RETENTION_DAYS` | Days to keep finished files (90) | No | Yes |

**Safety rules:** never paste a secret into chat, email, GitHub or a screenshot. If one leaks,
make a new one, store it again with `firebase apphosting:secrets:set`, push, and delete the old
one at the provider.
