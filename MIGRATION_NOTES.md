# Migration Notes — `fix/security-and-integrity`

## Breaking API Changes

| Old Endpoint / Behavior | New Endpoint / Behavior |
|---|---|
| Hand-rolled auth tokens & offline `apk_token_` fallback | Standard HS256 JWT (12 h expiry) + hashed refresh token stored in `sessions`. `POST /api/auth/refresh` and `POST /api/auth/logout` added. |
| `POST /api/auth/register` accepted client `kycStatus`, `policeVerification`, `ayushmanCard`, `pfAccountNumber` | Client-supplied KYC/welfare fields rejected/ignored; new workers always start as `Pending Verification`. `societyId` must exist. |
| `POST /api/auth/verify-otp` accepted hardcoded `1234`/`9999` | Random 6-digit OTP hash with 5-min expiry + attempt counter via `server/services/sms.js`. Returns `501` in production if no SMS provider is configured. |
| `GET /api/workers` & `/:id` returned `phone` and internal fields | Public allowlist serializer omits `phone`, Aadhaar hashes, and internal columns. |
| `POST /api/bookings` trusted client `customerName`, `workerName`, `hourlyRate`, `totalAmount` | Derived strictly from `req.user` and DB rows; wage floor enforced (`max(300, society.wageFloor)`); money stored as integer **paise**. |
| Generic `PATCH /api/bookings/:id/status` | Blocked (`403`). Use explicit state-machine endpoints: `/accept`, `/photo`, `/approve`, `/redo`, `/cancel`, and payment verification. |
| Legacy `POST /api/bookings/:id/pay` | Returns `410 Gone`. Use `POST /api/bookings/:id/payment-order` + `POST /api/payments/verify` (or `/api/payments/webhook`). |
| `POST /api/emergency/sos` & `/emergency/standdown` | Unified to `POST /api/sos`, `GET /api/sos/active`, `GET /api/sos/stream` (SSE), `POST /api/sos/:id/location`, and `POST /api/sos/:id/resolve` (personal hashed PIN or society admin). |
| `GET /api/worker/my-stats?userId=...` | Non-admins always read their own stats derived from `req.user.id` / `users.workerId`. |
| `localStorage` complaints, ratings, active SOS, `restful-api.dev` sync | Removed. Persisted in SQLite (`complaints`, `ratings`, `sos_events`, `welfare_ledger`, `tender_bids`, `ncct_certificates`, `wage_ledger`). |

## New Environment Variables

### Backend (Render / Node.js)
- `JWT_SECRET` — **Required in production**, minimum 32 characters (`generateValue: true` in `render.yaml`).
- `DB_PATH` — Path to SQLite file (default `server/data/sahakar_seva.db`; Render uses `/var/data/sahakar_seva.db` on persistent disk).
- `SEED_DEMO_DATA` — `true` in dev/test, **`false` in production**. Use `npm run create-admin` to provision production admins.
- `CORS_ORIGINS` — Comma-separated allowlist (e.g. `https://your-app.vercel.app,capacitor://localhost,https://localhost`).
- `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` — Razorpay credentials (falls back to labelled `demo` provider only when `NODE_ENV !== 'production'`).
- `SMS_PROVIDER` — `console` (dev only) or `none` (returns `501` in prod until integrated with a real SMS gateway).
- `SENTRY_DSN` — Optional error reporting hook.

### Frontend (Vercel / Vite)
- `VITE_API_URL` — Backend API base URL ending in `/api`.
- `VITE_DEMO_MODE` — Set to `true` only for demos to show demo-login helpers and DigiLocker OTP autofill.
- `VITE_SENTRY_DSN` — Optional frontend error reporting hook.

## Deploying on Render + Vercel

1. **Render (Backend)**
   - Use `render.yaml` (`plan: starter` with persistent disk mounted at `/var/data`).
   - Set `SEED_DEMO_DATA=false`, `DB_PATH=/var/data/sahakar_seva.db`, `CORS_ORIGINS`, and Razorpay keys.
   - Run `npm run create-admin` once from the Render Shell to create the initial admin user.
2. **Vercel (Frontend)**
   - Set `VITE_API_URL=https://<your-render-service>.onrender.com/api` and `VITE_DEMO_MODE=false`.
   - Deploy from the repository root (`npm run build`, output `dist/`).
