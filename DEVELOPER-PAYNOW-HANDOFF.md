# CV Gulf Pro — Developer PayNow & Production Infrastructure Handoff

## 1. Tech Stack
- **Language:** TypeScript (strict mode)
- **Frontend:** React 19, Vite 6, Tailwind CSS 4, React Router 7
- **Backend:** TypeScript Node.js Serverless Functions on Vercel (`api/` + `server/`)
- **Domain:** `https://www.cvgulfpro.com` (Vercel project `uae-cv-generator`, `prj_Y5wv4PnhnetrBi0nXhpPVNspVkRe`)

## 2. PayNow Payment Integration Architecture
The unverified `POST /api/auth/unlock` demo route is **locked down** (returns HTTP `402 payment_required` in production). Lifetime Access (`unlocked: true`) is granted **only** after a verified server-side payment callback.

### Key Files
| File | Role |
|---|---|
| `server/payments-paynow.ts` | Production PayNow initiate + SHA-512 webhook verification + Redis payment tracking |
| `server/auth.ts` | Session/account storage + `markAccountUnlockedById(accountId, reference)` + locked-down `/api/auth/unlock` |
| `src/lib/session.tsx` | `auth.unlock()` calls `POST /api/payments/paynow/initiate` and redirects to PayNow `browserurl` |
| `src/components/MembershipModal.tsx` | 49 AED Once-Off Lifetime Access modal wired directly to PayNow checkout |
| `api/payments/[...path].ts` | Vercel serverless entry point routing `/api/payments/paynow/*` |

### Endpoints
1. **`POST /api/payments/paynow/initiate`**
   - Requires authenticated session cookie (`401` if signed out).
   - Reads `PAYNOW_INTEGRATION_ID` & `PAYNOW_INTEGRATION_KEY` from Vercel env vars.
   - Returns `503 paynow_not_configured` cleanly until credentials are added.
   - When configured: generates reference `CVGP-<timestamp>-<hex>`, computes PayNow SHA-512 hash, persists pending checkout record, calls PayNow `initiatetransaction`, and returns `{ redirectUrl, pollUrl, reference, amount: "13.35", currency: "USD" }`. The customer-facing price remains AED 49; PayNow charges USD 13.35.
2. **`POST /api/payments/paynow/webhook`**
   - Accepts PayNow server-to-server result callback (`application/x-www-form-urlencoded` or JSON).
   - Verifies PayNow SHA-512 `hash` with `PAYNOW_INTEGRATION_KEY` (or `x-paynow-signature` HMAC-SHA256 with `PAYNOW_WEBHOOK_SECRET`). Rejects invalid signatures with `403`.
   - Refuses the webhook when `amount` is missing, and rejects a `pollUrl` that is not on a PayNow domain.
   - When `status` is `Paid` (or `Awaiting Delivery` / `Delivered`), polls PayNow, records payment as paid, and calls `markAccountUnlockedById(userId, reference)` so the user's Lifetime Access activates permanently.
3. **`GET /api/payments/paynow/status`**
   - Reads the stored record. When the status is pending and a PayNow `pollUrl` exists, the server polls PayNow with the same hash, reference, and amount checks, then unlocks.

## 3. Required Vercel Environment Variables

### Already Configured
- Redis (`UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`) is configured.
- `SESSION_SECRET` is configured.
- `FF_USAGE_LIMITS=true` is configured.
- AI and job-search provider keys are configured on the server.

### To Add Before Paid Checkout Goes Live
| Env Var | Purpose | Required? |
|---|---|---|
| `PAYNOW_INTEGRATION_ID` | PayNow Merchant Integration ID | Required for live USD 13.35 checkout |
| `PAYNOW_INTEGRATION_KEY` | PayNow Merchant Integration Key (SHA-512 signing & verification) | Required for live USD 13.35 checkout |
| `PAYNOW_RETURN_URL` | Browser return URL (default: `https://www.cvgulfpro.com/dashboard?payment=return`) | Optional override |
| `PAYNOW_RESULT_URL` | Server webhook URL (default: `https://www.cvgulfpro.com/api/payments/paynow/webhook`) | Optional override |
| `PAYNOW_WEBHOOK_SECRET` | Optional secondary HMAC-SHA256 header secret | Optional |
| `RESEND_API_KEY` | Transactional email for verification, password reset, and support | Required before verification email can send |
| `RESEND_FROM_EMAIL` | From address, typically `CV Gulf Pro <support@cvgulfpro.com>` | Required with Resend |
| `ADMIN_EMAILS` | Comma-separated admin account emails | Required for `/admin` |
| `CRON_SECRET` | Bearer secret for `/api/cron/*`. Cron refuses the request when this is unset. | Required |
| `TURNSTILE_SITE_KEY` / `TURNSTILE_SECRET_KEY` | Bot protection when `FF_BOT_PROTECTION=true` | Required if bot protection is on |
| `WHATSAPP_ACCESS_TOKEN` | Meta WhatsApp Cloud API token | Required for WhatsApp alerts |
| `WHATSAPP_PHONE_NUMBER_ID` | Meta WhatsApp phone number id | Required for WhatsApp alerts |
| `WHATSAPP_TEMPLATE_NAME` | Approved template name | Required for WhatsApp alerts |
| `WHATSAPP_TEMPLATE_LANGUAGE` | Template language code, default `en` | Optional |
| `WHATSAPP_WEBHOOK_VERIFY_TOKEN` | Verify token for `/api/alerts/whatsapp-webhook` | Required for STOP opt-out webhook |
| `WHATSAPP_APP_SECRET` | Meta app secret for webhook signature checks | Recommended |
| `SUPPORT_EMAIL` | Destination support inbox (default: `support@cvgulfpro.com`) | Optional |

## 4. Verification Commands
```bash
npx tsc --noEmit
npm test
npm run build
```
