# CV Gulf Pro — Operations Runbook

## 1. Emergency: Pause or Resume AI Globally
- **Via Admin Console:** Sign in with an account listed in `ADMIN_EMAILS`, open `/admin`, and click **Pause AI Globally** (or **Resume AI**).
- **Via API:** `POST /api/admin/breaker` with `{"paused": true, "reason": "manual_pause"}` (authenticated admin session required).
- **Automatic Trips:** The global breaker trips automatically when `GLOBAL_DAILY_AI_BUDGET` reaches 100% or when the AI provider returns an insufficient-funds / quota error (member quota is never consumed on provider errors).

## 2. Flipping Feature Flags (Zero Code Change)
In **Vercel → Project Settings → Environment Variables**, toggle any flag between `false` (OFF) and `true` (ON) per environment (Preview / Production), then redeploy:
- `FF_OVERSTAY_GUIDE` — enables `/uae-overstay-fines` and nav/footer links
- `FF_PLATINUM_WAITLIST` — enables `/platinum` (Coming Soon) and waitlist API
- `FF_USAGE_LIMITS` — enables fair-use caps, daily AI limits, UAE Guide download limits (1 free / 10 paid), and dashboard usage meter
- `FF_BOT_PROTECTION` — enables Cloudflare Turnstile verification on protected endpoints

## 3. Changing a Price or Cap Without Deployment
- **Admin API:** `POST /api/admin/plan-config` with any subset of `plan_config` fields (e.g., `{"cvLifetimeCap": 75, "creditPack25PriceUsd": 7.9}`).
- **Database:** Update the corresponding row in `public.plan_config` in Supabase.
- **Cost Review Rule:** When `avgAiCostPerPaidMemberAed` in `/admin` exceeds `15 AED` after 100 paid members, lower `cvLifetimeCap` / `coverLetterLifetimeCap` or `dailyAiCvCoverLimit` via `plan_config`.

## 4. Rotating Keys & Secrets
1. Generate a new secret in the provider console (Upstash, PayNow, Cloudflare Turnstile, Resend, AI provider, or `SESSION_SECRET`).
2. Update the variable in Vercel for the target environment (keep Preview and Production keys separate).
3. Trigger a fresh deployment and verify `/api/health`.
4. Revoke the old key at the provider.

## 5. Rolling Back a Feature or Database Migration
- **Instant Feature Rollback:** Set the relevant `FF_*` environment variable to `false` in Vercel. The feature becomes invisible immediately with zero data loss.
- **Database Rollback:** Run `supabase/migrations/20261223000001_amendment_platform_controls_down.sql` against Supabase SQL Editor to drop only the newly added amendment tables (no pre-existing tables are affected).
