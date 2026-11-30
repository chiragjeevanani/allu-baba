# Deployment, backup and restore

Use a separate database, storage bucket, provider account and set of secrets for development, staging and production.

## 1. Backend

1. Create a MongoDB database that is a replica set, such as MongoDB Atlas. Transactions need a replica set. Development and tests use MongoDB 7.
2. Put the settings from `backend/.env.example` in your host's secrets manager, not in a file in the project:
   - `NODE_ENV=production`
   - `PUBLIC_API_URL`, starting with `https://`
   - `CORS_ORIGINS`, left empty, because the website and admin panel use the same address as the API
   - `PAYMENT_RETURN_URL`, set to `https://YOUR-SITE/payments`, so members return there after paying
   - Different random values for `JWT_SECRET`, `HASH_SECRET` and `MEDIA_SECRET`
   - `MONGODB_URI` (the `mongodb+srv://` string from Atlas) and `MONGODB_DB`
   - `DEMO_MODE=false`. Only a public demo with fictional data should set it to `true`: it allows the mock sign-in code 123456 and test payments, so anyone can sign in as any account.
   - `TRUST_PROXY_HOPS`, set to the exact number of proxies in front of the API. If it's wrong, rate limits may count everyone as one person, or be easy to avoid.
   - `STORAGE_PROVIDER=s3` with a **private** bucket. Local storage only suits a single server that has backups.
3. Run `npm ci --omit=dev`, then `npm start`. The API creates any missing indexes and reference data when it starts, so back up the database first.
4. Run `npm run grant-admin -- +91XXXXXXXXXX` once to create the first Super Admin.
5. Check `/health` with your monitoring service. Collect the API's logs, and set alerts for `"level":"error"` and for `"refresh token reuse"`.

Changing `JWT_SECRET` ends current access tokens, and apps get new ones automatically. Changing `MEDIA_SECRET` breaks current post media links until the app reloads its posts. **Changing `HASH_SECRET` signs everyone out** and resets the referral device checks.

## 2. Website and admin panel

They're built together, and **`mobile/src` must be next to `frontend/`** during the build. In `frontend/`, run `npm ci` and `npm run build`, then host `frontend/dist` over HTTPS. The website is at `/` and the admin panel is at `/admin`. **Send `/api` to the backend from the same address**, because the sign-in cookies depend on it. All other paths should load `index.html`. Example for nginx:

```nginx
location /api/ {
  proxy_pass http://127.0.0.1:4000;
  proxy_set_header Host $host;
  proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
  proxy_set_header X-Forwarded-Proto $scheme;
  client_max_body_size 60m;
}
location / { try_files $uri /index.html; }
```

With this setup, `TRUST_PROXY_HOPS` is `1`. Blocking `/admin` on its own doesn't protect the admin API. If you can, only allow your office network or VPN to reach both `/admin` and `/api/v1/admin/`.

Pages are built in the browser, so search engines may not read them all, and shared links don't show a preview. Fixing this needs server-side rendering, which isn't included.

## 3. Outside services

| Service | Setup |
|---|---|
| WhatsApp | Create an approved **authentication** template in `en_US` with a copy-code button, then fill in the `WHATSAPP_*` settings. For a template in another language, change the language code in `providers/whatsapp.js`. |
| Razorpay | Set the webhook to `https://YOUR-API/api/v1/payments/webhook`. Turn on `payment_link.paid`, `payment_link.cancelled`, `payment_link.expired`, `refund.processed`, `refund.failed` and `payment.dispute.created`. Use the same webhook secret in `RAZORPAY_WEBHOOK_SECRET`. |
| Firebase | Add an Android app named `com.allubaba.app`. Put `google-services.json` in `mobile/android/app/`. Put the service account details in the `FCM_*` settings. |
| S3 | Give the API permission to read, write and delete files in its bucket only. |

Test each service on staging. For payments, test success, failure, expiry, a refund and a webhook that's sent twice. None of these services has been tested with a real account yet.

## 4. Android app

1. Set `RELEASE_API_URL` in `mobile/src/config.js` to your live https address.
2. Create a release key and keep a secure backup. You need it for future updates.

   ```sh
   keytool -genkeypair -v -storetype PKCS12 -keystore allu-release.keystore -alias allu -keyalg RSA -keysize 2048 -validity 10000
   ```

3. Put these in `~/.gradle/gradle.properties`, never in the project:

   ```properties
   ALLU_STORE_FILE=D:/keys/allu-release.keystore
   ALLU_STORE_PASSWORD=...
   ALLU_KEY_ALIAS=allu
   ALLU_KEY_PASSWORD=...
   ```

4. Increase `versionCode` and update `versionName` in `mobile/android/app/build.gradle`.
5. In `mobile/android`, run `./gradlew bundleRelease`. On Windows, use `.\gradlew.bat bundleRelease` from a folder that starts with a capital letter, such as `D:\`.
6. Replace the default React Native app icon, then upload the `.aab` file to a Play Console testing track first.

Without a release key, release builds are left unsigned. They are never signed with the public debug key.

## 5. Backup and restore

**These steps haven't been tested.** Before launch, do a full restore on staging and record the result.

- Use your database host's encrypted automatic backups with point-in-time recovery. Also make a daily encrypted copy and keep it somewhere else.
- Turn on encryption and versioning for the storage bucket. Version history also keeps deleted files, so set it to expire in line with your privacy policy.
- Back up your secrets separately and limit who can open them.

Back up (this needs `age` for encryption):

```sh
set -o pipefail
mongodump --uri="$MONGODB_URI" --db=allu_baba --archive --gzip | age -r "$BACKUP_PUBLIC_KEY" > "allu-$(date +%F).archive.age"
```

Restore into a **new, empty** database, never over the live one:

```sh
set -o pipefail
age -d -i backup.key allu-2026-12-01.archive.age | mongorestore --uri="$RESTORE_URI" --archive --gzip --nsFrom="allu_baba.*" --nsTo="allu_restore_test.*"
```

Then:

1. Compare the number of rows in `users`, `payments`, `points_ledger` and `audit_logs` with the live database at the time of the backup.
2. Start a staging API that uses the restored database and **test provider accounts**. Run `/health`, sign in, and check a payment and a post with a photo.
3. **Repeat any account deletions completed since the backup was made**, because the backup still has that data.
4. Check every payment since the backup against Razorpay.
5. Record who ran the test, when, how long it took and how much data would have been lost. Repeat it every three months.
