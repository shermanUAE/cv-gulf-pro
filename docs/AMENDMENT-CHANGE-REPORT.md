# CV Gulf Pro — Amendment Change Report

**Branch:** `feat/hero-slider-and-amendment`  
**Date:** 2026-12-23  
**Base Commit:** `origin/main`  
**Engineering Policy:** Strictly additive. Zero existing routes, tables, columns, RLS policies, or environment variables were renamed, deleted, or refactored.

---

## 1. Existing Files Touched (Minimal Hooks Only)

Exact diff counts (`git diff --numstat`):

```text
41	0	package-lock.json
2	0	package.json
112	3	server/router.ts
13	0	src/App.tsx
18	1	src/components/AuthPage.tsx
2	0	src/components/Dashboard.tsx
2	4	src/components/Landing.tsx
17	1	src/components/SiteHeader.tsx
22	0	src/components/UaeGuide.tsx
45	1	vercel.json
```

| Existing File | Purpose of Minimal Hook |
|---|---|
| `src/components/Landing.tsx` | Replaced static hero `<img>` with `<HeroSlider />` rotating through the 10 optimized UAE landmark photos. |
| `src/App.tsx` | Wrapped app in `<FeatureFlagsProvider>`, rendered non-blocking `<TermsBanner />`, and registered additive routes `/uae-overstay-fines`, `/platinum`, `/terms`, and `/admin`. |
| `src/components/SiteHeader.tsx` | Conditionally renders `Overstay & Fines` (when `FF_OVERSTAY_GUIDE` is ON), `Platinum (Coming Soon)` (when `FF_PLATINUM_WAITLIST` is ON), and footer link to `/terms`. |
| `src/components/Dashboard.tsx` | Rendered `<UsageMeter />` (invisible unless `FF_USAGE_LIMITS` is ON). |
| `src/components/UaeGuide.tsx` | Added `FF_USAGE_LIMITS` check before PDF download to enforce 1 free download per visitor (signup required) and 10 free downloads for paid members. |
| `src/components/AuthPage.tsx` | Added versioned `Terms & Fair-Use Policy` consent checkbox on signup and recorded acceptance via `POST /api/usage/terms-accept`. |
| `server/router.ts` | Registered additive `/api/*` routes and wrapped existing AI routes with the 1-line `withAiGuard()` helper (passes through unchanged when flags are OFF; falls back to existing behaviour if the helper throws). |
| `vercel.json` | Added security headers (CSP, HSTS, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`, `Permissions-Policy`) and scheduled crons for monthly guide fact verification and daily 90-day recording cleanup. |
| `package.json` / `package-lock.json` | Added `@upstash/ratelimit` and `@upstash/redis` per Section 8. |

---

## 2. New Dependencies Added

| Package | Purpose |
|---|---|
| `@upstash/ratelimit` | Sliding-window / token-bucket rate limiting backed by Upstash Redis (`cvgp:{env}:{purpose}:{id}`). |
| `@upstash/redis` | Serverless HTTPS Redis client for rate limiting, daily UAE-midnight counters, webhook idempotency (`SET NX`), and `plan_config` / `guide_facts` caching. |

---

## 3. New Files Added

- **Hero Slider:** `src/components/HeroSlider.tsx`, `public/images/hero-slider/01-emirates-palace.jpg` … `10-abu-dhabi-skyline.jpg` (10 optimized 1600×900 progressive JPEGs, 1.89 MB total).
- **Database Migrations & Rollback:**
  - `supabase/migrations/20261223000001_amendment_platform_controls.sql` (10 additive tables with `CREATE TABLE IF NOT EXISTS` + full Row Level Security policies).
  - `supabase/migrations/20261223000001_amendment_platform_controls_down.sql` (documented rollback script).
- **Config & Feature Flags:** `src/lib/plan-config.ts`, `src/lib/feature-flags.tsx`, `server/feature-flags.ts`, `server/plan-config.ts`.
- **Security, Guard, Rate Limit & AI Metering:** `server/ratelimit.ts`, `server/prompt-guard.ts`, `server/ai-metering.ts`, `server/guard.ts`, `server/usage.ts`.
- **New Product Modules:** `server/guide-facts.ts`, `server/platinum.ts`, `server/admin.ts`, `src/components/OverstayGuide.tsx`, `src/components/Platinum.tsx`, `src/components/Terms.tsx`, `src/components/TermsBanner.tsx`, `src/components/UsageMeter.tsx`, `src/components/AdminDashboard.tsx`.
- **Config, Tests & Docs:** `.env.example`, `tests/amendment.test.ts`, `docs/AMENDMENT-CHANGE-REPORT.md`, `docs/OPERATIONS-RUNBOOK.md`, `docs/THIRD-PARTY-SETUP-GUIDE.md`.

---

## 4. Section 14 Test Results

- `npx tsc --noEmit`: **PASS** (0 errors)
- `npm test` (`vitest run`): **36 / 36 PASS** across 4 test files:
  - `tests/model.test.ts` (11/11)
  - `tests/accounts.test.ts` (5/5)
  - `tests/cv-export.test.ts` (8/8)
  - `tests/amendment.test.ts` (12/12): feature flags OFF default, `guard()` pass-through when OFF, 101st CV & cover letter cap + credit pack unlock, 11th daily AI block (credits do not bypass daily limit), 1 free visitor / 10 paid member UAE Guide downloads, 2nd anonymous visitor free cover letter block, 9 AED extra mock interview PayNow SHA-512 webhook + idempotency + bad signature 403, unauthenticated AI 401 + Turnstile missing/reused 403 + Redis outage fail-closed 503, prompt-injection delimiting & secret/URL filtering, Platinum disposable email 400 + silent honeypot, Overstay guide citations + >60-day stale detection, 100-concurrent-user global AI cap + provider funding error breaker trip.
- `npm run build`: **PASS**

---

## 5. Legal Review Notice (Required Before Launch)

> **IMPORTANT:** The Governing Law, Dispute Resolution, and Fair-Use wording on `/terms` (`src/components/Terms.tsx`) is a structured operational draft and **must be reviewed and approved by a UAE-qualified lawyer before commercial launch**. Do not treat it as final legal advice.


---

## 6. Production Launch Adjustments (approved by Sherman, 2026-12-23)

- **PayNow is in USD.** The launch credit pack (25 extra generations) is priced at **USD 7.90** (29 AED at the 3.6725 AED/USD peg). Extra mock interviews are **USD 2.45** (9 AED). New plan_config keys: credit_pack_25_price_usd, extra_mock_interview_usd, aed_per_usd (additive migration 20261223000002_plan_config_usd_prices.sql + _down.sql). POST /api/payments/addon/initiate now returns currency "USD" and, when PayNow credentials are configured, initiates the PayNow transaction with the USD amount using the existing SHA-512 hash helper. The existing 49 AED membership checkout (server/payments-paynow.ts) was not changed.
- **Hero slider:** auto-advance slowed from 5s to 8.5s; 1200ms crossfade; images object-cover object-center full-bleed; zoom removed; navy-tinted gradient overlay replaced with an even neutral bg-black/52 scrim so no navy band appears at the bottom of the hero.
- Platinum VIP remains Coming Soon with "planned" wording (no confirmed partners).
