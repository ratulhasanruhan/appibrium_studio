# Appibrium Studio · Configuration & API Integration Guide

This guide explains how to connect your Firebase project, Resend email service, and SMS API gateway to your local deployment.

---

## 1. Setup Your Local Environment File

Create a file named `.env.local` in the project root and fill in the values described below.

---

## 2. Firebase Configuration (Database & Auth)

We use Firebase (free Spark plan) for the Firestore database and authentication.

### Step 1: Create a Project
1. Go to the [Firebase Console](https://console.firebase.google.com/) and create a project.
2. **Build → Firestore Database → Create database** (production mode).
3. **Build → Authentication → Sign-in method**: enable **Email/Password** and turn on **Email link (passwordless sign-in)**.
4. **Authentication → Settings → Authorized domains**: add your production domain (`localhost` is allowed by default).

### Step 2: Web App Keys
**Project settings → General → Your apps → Add app → Web**, then copy the config into `.env.local`:
```env
NEXT_PUBLIC_FIREBASE_API_KEY=
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=your-project
NEXT_PUBLIC_FIREBASE_APP_ID=
```

### Step 3: Service Account (server only)
**Project settings → Service accounts → Generate new private key**, then copy three fields from the downloaded JSON:
```env
FIREBASE_PROJECT_ID=your-project
FIREBASE_CLIENT_EMAIL=firebase-adminsdk-xxxxx@your-project.iam.gserviceaccount.com
FIREBASE_PRIVATE_KEY="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----\n"
```

### Step 4: Security Rules & Staff Roles
Firestore needs no schema setup; collections are created on first write.

```bash
npm run deploy-rules                          # publishes firestore.rules
npm run set-role -- you@example.com owner     # owner | admin | administrator | manager | finance
```
Only users holding one of those roles can read or write Firestore from the browser. A user must sign out and back in after a role change.

### Step 5: File Storage (Vercel Blob)
In Vercel open your project → **Storage → Create → Blob** (private access) and connect it. Vercel adds `BLOB_READ_WRITE_TOKEN` automatically; copy it into `.env.local` for local use.

### Migrating From Appwrite
The script only reads from Appwrite. It copies every collection, user and file with the same IDs, keeps a local copy in `migration-backup/`, and then compares both sides.

```env
APPWRITE_ENDPOINT=https://cloud.appwrite.io/v1
APPWRITE_PROJECT_ID=
APPWRITE_API_KEY=          # read scopes: users, databases, collections, documents, buckets, files
```
```bash
npm run migrate-from-appwrite
```
It is safe to re-run. Check `migration-backup/report.json` for any mismatch before switching over.

---

## 3. Resend Email Integration

We use Resend to send beautifully structured transaction and proposal notifications to clients.

1. Create a free account at [Resend](https://resend.com/).
2. Under **API Keys**, click **Create API Key**.
3. Add it to your `.env.local`:
   ```env
   RESEND_API_KEY=re_your_api_key
   ```
4. Verify your sending domain (e.g. `appibrium.com`) in the Resend dashboard to send emails from your own domain.

---

## 4. Pluggable SMS API Gateway

We have a pluggable adapter built at `src/services/sms.ts` that normalizes BD mobile numbers (`+880...`) and sends HTTP requests.

Add your SMS provider parameters in `.env.local`:
```env
# The HTTP POST endpoint provided by SSL Wireless, Alpha Net, Bulk SMS BD, etc.
SMS_API_URL=https://api.your-sms-provider.com/send
# Your authorization API key / token
SMS_API_KEY=your_sms_api_key_here
# Your approved sender ID / mask (e.g., APPIBRIUM)
SMS_SENDER_ID=APPIBRIUM
```

---

## 5. Hosting & GitHub Deployment

- All business logic lives in Next.js route handlers, so deploy directly to **Vercel** by connecting it to your GitHub repo.
- Vercel will auto-build your Next.js application whenever you push to main. Just add your `.env.local` keys inside Vercel's **Environment Variables** panel.
