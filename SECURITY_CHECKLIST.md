# Security Checklist — `fix/security-and-integrity`

| Control | Status | Evidence |
|---|---|---|
| No default credentials in production | **PASS** | `SEED_DEMO_DATA` defaults to `false` in production; `server/db.js` skips demo user/worker/proposal seeds when false; `DEFAULT_ACCOUNTS` and offline login removed from `src/context/AuthContext.jsx`; `npm run create-admin` added. |
| No client-trusted identity | **PASS** | Bookings derive `customerId`, `customerName`, `customerPhone`, `workerName`, `workerPhone`, `societyName`, and pricing strictly from `req.user` and DB rows. `my-stats`, `passbook`, `claim`, `rentals`, `enrollments`, and `sabha/vote` ignore client-supplied identity for non-admins. |
| Every route has auth + authorization | **PASS** | All mutating and private read routes require `authenticateToken` and enforce role/ownership/society scoping (`server/middleware/auth.js`, `server/routes/*.js`). Verified by 24 integration tests in `tests/server.test.js`. |
| Payments only confirmed server-side | **PASS** | `POST /api/bookings/:id/pay` returns `410`. Only `POST /api/payments/verify` (HMAC verified) and idempotent `POST /api/payments/webhook` move bookings to `Confirmed & Paid` inside an atomic transaction that writes `payments`, `welfare_ledger`, and `wage_ledger`. Client `setTimeout` fake removed. |
| Secrets only in env | **PASS** | `server/config.js` refuses to start in production if `JWT_SECRET` is missing or `< 32` chars. `.env` is gitignored; `.env.example` documents all variables. |
| PII not sent to third parties | **PASS** | `restful-api.dev` sync (`fetchCloudWorkers`, `pushCloudWorker`, `fetchCloudAccounts`, `pushCloudAccount`) completely removed from `src/utils/cloudSync.js`. Aadhaar stored masked (last 4 digits) + salted hash and never returned by any endpoint. |
| Tamper-evident wage ledger | **PASS** | `wage_ledger` has SQLite `BEFORE UPDATE` and `BEFORE DELETE` abort triggers (`trg_wage_ledger_no_update`, `trg_wage_ledger_no_delete`). `GET /api/nyaya/chain` recomputes hashes on every request and reports `valid` and `firstBrokenIndex`. |
| Production error handling | **PASS** | Global error handler in `server/app.js` logs errors with `pino` + `requestId` and hides raw `err.message` when `NODE_ENV === 'production'`. |
| Android transport & signing hardening | **PASS** | `android:usesCleartextTraffic="false"` in `AndroidManifest.xml`, `minifyEnabled true` and env-based release signing config in `android/app/build.gradle`, `apk/` added to `.gitignore`. |
