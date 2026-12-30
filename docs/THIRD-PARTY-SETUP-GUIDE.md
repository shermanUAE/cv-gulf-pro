# CV Gulf Pro — Third-Party Account Setup Guide

## 1. Upstash Redis (Rate Limiting, Caching & Persistence)
1. Create a **Pay-as-you-go** (or paid) Redis database at [console.upstash.com](https://console.upstash.com) in the region closest to UAE/EU (e.g., `me-central-1` or `eu-central-1`). Avoid the free tier for production traffic.
2. Copy the REST URL and REST Token into Vercel as:
   - `UPSTASH_REDIS_REST_URL`
   - `UPSTASH_REDIS_REST_TOKEN`

## 2. Cloudflare Turnstile (Anti-Bot Verification)
1. In the Cloudflare Dashboard, go to **Turnstile → Add widget**.
2. Add domains: `cvgulfpro.com`, `www.cvgulfpro.com`, and your Vercel preview domain.
3. Copy the Site Key and Secret Key into Vercel as:
   - `TURNSTILE_SITE_KEY`
   - `TURNSTILE_SECRET_KEY`
4. Set `FF_BOT_PROTECTION=true` when ready to enforce.

## 3. Vercel WAF / Bot Protection
1. In **Vercel → Project → Firewall**, enable **Attack Challenge Mode** / Bot Protection (or Vercel BotID on eligible plans).
2. Add a custom rate-limit rule on `/api/*` for abusive IP bursts (e.g., >100 req/min per IP).

## 4. Supabase Database Migrations & RLS
1. Open **Supabase → SQL Editor** and run `supabase/migrations/20261223000001_amendment_platform_controls.sql`.
2. Confirm RLS is enabled on all 10 new tables under **Authentication → Policies**.
3. Keep `SUPABASE_SERVICE_ROLE_KEY` strictly in server-side Vercel env vars—never expose it to the browser.

## 5. Resend (Owner Alerts & Platinum Double Opt-In)
1. Verify `cvgulfpro.com` DNS records (SPF, DKIM) in [resend.com](https://resend.com).
2. Set `RESEND_API_KEY`, `RESEND_FROM_EMAIL=support@cvgulfpro.com`, and `OWNER_ALERT_EMAIL` in Vercel.

## 6. Job search daily caps
1. Set `JSEARCH_DAILY_CAP` (default `6`) so the RapidAPI free tier of 200 requests a month is not exhausted by public searches.
2. Set `JOOBLE_DAILY_CAP` (default `90`) to stay under Jooble's free daily allowance.
3. These caps count only real upstream calls. Cache hits and the free LinkedIn, Firecrawl, and Gulf Careers sources are not counted. When a cap is reached, that provider is skipped with status `capped`.
4. Set `JOBS_GET_RATE_LIMIT` (default `60`) and `JOBS_GET_RATE_WINDOW_SECONDS` (default `600`) to cap GET `/api/jobs/search` per IP and per signed-in user.
5. Set `JOBS_GULFCAREERS_ENABLED=false` to disable the Gulf Careers adapter without a deploy. Edarabia is not integrated as a direct source because its terms forbid automated extraction.

## 7. AI Provider Auto-Recharge & Spend Limits (Owner Action)
1. On your AI provider's billing page, enable **Auto-Recharge** on your business card so the balance tops up automatically before hitting zero.
2. Set a **Monthly Spend Limit** above expected traffic and mirror that AED figure in `AI_PROVIDER_MONTHLY_LIMIT_AED` so CV Gulf Pro emails you at 80% monthly spend.
