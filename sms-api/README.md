# EvacReady SMS API

EvacReady sends SMS alerts through IPROG SMS using a Cloudflare Worker. Firebase
Authentication identifies the sender, and Firestore stores the announcement,
delivery summary, and one result log per recipient. The frontend never receives
the IPROG API token. This setup keeps SMS sending outside Firebase Cloud
Functions and works with Firebase Spark.

An IPROG success response means the provider accepted/queued the request. It is
recorded as `queued`, **not** `delivered`; a delivery receipt is not currently
configured.

## 1. Prepare an IPROG SMS account

1. Register for an account at [IPROG SMS](https://www.iprogsms.com/).
2. Complete any account verification requested by IPROG.
3. In the IPROG account, locate and copy the API token. Do not send it in chat,
   commit it, or add it to frontend environment variables.
4. Add SMS credits to the account before attempting a real message. Check the
   IPROG dashboard for the current verification, credit, and sender requirements.
5. Refer to the [official IPROG API documentation](https://www.iprogsms.com/api/v1/documentation)
   for current API behavior and account requirements.

## 2. Configure and deploy the Cloudflare Worker

Run commands from the repository root. First, authenticate Wrangler to the
Cloudflare account that will host the Worker:

```powershell
npx wrangler login
```

Store the Firebase web API key as a Worker secret. This lets the Worker verify
Firebase ID tokens; the key is read from the Firebase web app configuration in
`src/services/firebase.js`.

```powershell
npx wrangler secret put FIREBASE_API_KEY --config sms-api/wrangler.toml
```

Store the IPROG API token as a Worker secret. Wrangler prompts for the value;
enter it in the terminal, not in chat or source code:

```powershell
npx wrangler secret put IPROG_SMS_API_TOKEN --config sms-api/wrangler.toml
```

The command above creates/updates the secret binding read by the Worker as
`env.IPROG_SMS_API_TOKEN`. Secret names can be checked without exposing their
values:

```powershell
npx wrangler secret list --config sms-api/wrangler.toml
```

Deploy the Worker using the existing project configuration. The configuration
sets the Firebase project and allowed website origins:

```powershell
npx wrangler deploy --config sms-api/wrangler.toml
```

Copy the deployed Worker URL. Its send endpoint is
`https://<worker-name>.<account>.workers.dev/api/send-alert`.

## 3. Deploy Firestore security rules

The Worker uses the signed-in Firebase user's ID token for Firestore access.
These rules authorize the alert author to update queued/failed summaries and
write recipient logs, while preventing those records from being marked
delivered without a delivery receipt.

```powershell
npx -y firebase-tools@latest deploy --only firestore:rules --project evacready
```

This command deploys rules only; it does not deploy Firebase Functions or
change the Firebase billing plan.

## 4. Configure and deploy the frontend

Add the Worker endpoint to `.env.local` (create it by copying `.env.example` if
needed). `VITE_SMS_API_URL` is public configuration and must contain only the
Worker URL, never the IPROG API token:

```dotenv
VITE_SMS_API_URL=https://<worker-name>.<account>.workers.dev/api/send-alert
```

Build the website so Vite includes the Worker URL:

```powershell
npm run build
```

Deploy the generated site to Firebase Hosting:

```powershell
npx -y firebase-tools@latest deploy --only hosting --project evacready
```

If you change the Hosting domain, add its exact origin to `ALLOWED_ORIGINS` in
`sms-api/wrangler.toml` and redeploy the Worker.

## 5. Test SMS sending

Start with one authorized Philippine mobile number that you control. Confirm
that the account is verified and has credits, then send a single-recipient alert
from the app. A successful API submission is shown and logged as **queued**;
verify receipt on the test phone separately. Do not use a third party's number
without their authorization.

The Worker converts valid Philippine numbers to `639XXXXXXXXX` and rejects
invalid numbers. It checks Firebase authentication, sender role, staff
barangay scope, saved recipient list, and recipient roles before sending. Each
recipient result, provider message ID when supplied, and sanitized provider
response are recorded below the announcement in
`smsDeliveryLogs/{recipientUid}`. Invalid tokens, insufficient credits, invalid
numbers, and provider/network failures are recorded as failures. No live SMS
is sent as part of setup or deployment.
