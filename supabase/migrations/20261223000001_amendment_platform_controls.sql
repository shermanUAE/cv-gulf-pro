-- Migration: 20261223000001_amendment_platform_controls.sql
-- Additive-only platform controls, fair-use metering, credit packs, AI cost ledger,
-- overstay guide facts, Platinum waitlist, and versioned terms acceptances.
-- All tables enforce Row Level Security (RLS). All writes happen server-side via service role.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Plan configuration (prices, caps, limits — read-only to clients)
CREATE TABLE IF NOT EXISTS public.plan_config (
  key text PRIMARY KEY,
  value_num numeric,
  value_text text,
  description text,
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.plan_config (key, value_num, value_text, description) VALUES
  ('member_price_aed', 49, NULL, 'Once-off Member Lifetime Access price in AED'),
  ('extra_mock_interview_aed', 9, NULL, 'Extra mock interview price in AED'),
  ('extra_mock_interview_usd', 2.45, NULL, 'Extra mock interview price in USD sent to PayNow (9 AED at 3.6725 AED/USD)'),
  ('platinum_price_aed', 790, NULL, 'Platinum VIP founding cohort price in AED (Coming Soon)'),
  ('cv_lifetime_cap', 100, NULL, 'Maximum CVs created/downloaded per member'),
  ('cover_letter_lifetime_cap', 100, NULL, 'Maximum cover letters generated per member'),
  ('daily_ai_cv_cover_limit', 10, NULL, 'Daily AI CV & cover letter generations per member (resets midnight UAE UTC+4)'),
  ('daily_ai_insights_limit', 20, NULL, 'Daily AI industry insights requests per member (resets midnight UAE UTC+4)'),
  ('included_mock_interviews', 1, NULL, 'Included mock interviews per member'),
  ('visitor_free_cover_letters', 1, NULL, 'Free cover letters per anonymous visitor (download gated behind signup)'),
  ('visitor_free_guide_downloads', 1, NULL, 'Free UAE Guide downloads per anonymous visitor (must sign up to download)'),
  ('paid_guide_downloads', 10, NULL, 'Free UAE Guide downloads included for paid members'),
  ('credit_pack_25_price_aed', 29, NULL, '25 extra CV/cover letter generations credit pack price in AED'),
  ('credit_pack_25_price_usd', 7.90, NULL, 'Credit pack launch price in USD sent to PayNow (29 AED at 3.6725 AED/USD)'),
  ('aed_per_usd', 3.6725, NULL, 'AED/USD peg used for USD conversion'),
  ('credit_pack_25_credits', 25, NULL, 'Credits included in credit_pack_25'),
  ('ai_reserve_pct', 30, NULL, 'Percentage of credit pack sales reserved for AI provider cost'),
  ('avg_ai_cost_alert_aed', 15, NULL, 'Admin alert threshold for average AI cost per paid member in AED')
ON CONFLICT (key) DO NOTHING;

-- 2. Usage counters (lifetime/period totals per user & resource)
CREATE TABLE IF NOT EXISTS public.usage_counters (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  resource text NOT NULL CHECK (resource IN ('cv', 'cover_letter', 'mock_interview', 'guide_download')),
  period text NOT NULL DEFAULT 'lifetime',
  count integer NOT NULL DEFAULT 0 CHECK (count >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, resource, period)
);

-- 3. Usage events (append-only audit log)
CREATE TABLE IF NOT EXISTS public.usage_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  resource text NOT NULL,
  action text NOT NULL,
  cost_units numeric(12,4) NOT NULL DEFAULT 0,
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_usage_events_user_created ON public.usage_events (user_id, created_at DESC);

-- 4. Mock interviews (recordings, consent, 90-day retention, 9 AED extra unlocks)
CREATE TABLE IF NOT EXISTS public.mock_interviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'deleted')),
  recording_path text,
  score_json jsonb,
  paid boolean NOT NULL DEFAULT false,
  payment_ref text,
  consent_given boolean NOT NULL DEFAULT false,
  retain_until timestamptz NOT NULL DEFAULT (now() + interval '90 days'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_mock_interviews_user_created ON public.mock_interviews (user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_mock_interviews_retain ON public.mock_interviews (retain_until) WHERE recording_path IS NOT NULL;

-- 5. Credit balances & credit purchases
CREATE TABLE IF NOT EXISTS public.credit_balances (
  user_id uuid NOT NULL,
  resource text NOT NULL DEFAULT 'generation',
  credits integer NOT NULL DEFAULT 0 CHECK (credits >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, resource)
);

CREATE TABLE IF NOT EXISTS public.credit_purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  pack_key text NOT NULL,
  payment_ref text NOT NULL UNIQUE,
  credits integer NOT NULL CHECK (credits > 0),
  amount_aed numeric(10,2),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_credit_purchases_user ON public.credit_purchases (user_id, created_at DESC);

-- 6. AI cost ledger (per call cost tracking for circuit breakers & admin review)
CREATE TABLE IF NOT EXISTS public.ai_cost_ledger (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid,
  endpoint text NOT NULL,
  cost_units numeric(12,4) NOT NULL DEFAULT 1,
  cost_aed numeric(10,4) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ai_cost_ledger_created ON public.ai_cost_ledger (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ai_cost_ledger_user ON public.ai_cost_ledger (user_id, created_at DESC);

-- 7. Official UAE Overstay & Fines Guide facts (admin-editable without deployment)
CREATE TABLE IF NOT EXISTS public.guide_facts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  topic text NOT NULL UNIQUE,
  figure text NOT NULL,
  source_url text NOT NULL,
  authority text NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  verified_by text NOT NULL DEFAULT 'system',
  updated_at timestamptz NOT NULL DEFAULT now()
);

INSERT INTO public.guide_facts (topic, figure, source_url, authority, verified_at, verified_by) VALUES
  ('Standardized daily overstay fine', 'AED 50 per day for visit, tourist, and residence visa overstays (standardized across visa categories; confirm exact accrued balance on ICP or GDRFA portal)', 'https://u.ae/en/information-and-services/visa-and-emirates-id/visa-information/visa-fees', 'UAE Government Portal (u.ae) / ICP / GDRFA Dubai', '2026-12-23T00:00:00Z', 'launch-verification'),
  ('Residence visa cancellation grace period', 'Typically 30 to 180 days depending on visa category (standard employment vs Golden/Green/skilled categories); exact date is printed on the official cancellation paper', 'https://u.ae/en/information-and-services/visa-and-emirates-id/visa-information/general-provisions-for-the-residence-visa', 'UAE Government Portal (u.ae) / ICP', '2026-12-23T00:00:00Z', 'launch-verification'),
  ('Checking & paying federal overstay fines (Abu Dhabi, Sharjah, Ajman, UAQ, RAK, Fujairah)', 'Online via ICP Smart Services — Payment of Visa or Residence Violation Fine', 'https://icp.gov.ae/en/', 'Federal Authority for Identity, Citizenship, Customs and Port Security (ICP)', '2026-12-23T00:00:00Z', 'launch-verification'),
  ('Checking & paying Dubai overstay fines', 'Online via GDRFA Dubai — Fine Collection for Violators of Residency Law or Amer centres', 'https://www.gdrfad.gov.ae/en', 'General Directorate of Residency and Foreigners Affairs (GDRFA Dubai)', '2026-12-23T00:00:00Z', 'launch-verification'),
  ('Absconding / Absence from work report (mainland employers)', 'Filed by employer via MOHRE Absence From Work service; affects work permit and residency clearance until resolved', 'https://www.mohre.gov.ae/en/services/filing-a-labor-complaint-absence-from-work-2022', 'Ministry of Human Resources and Emiratisation (MOHRE)', '2026-12-23T00:00:00Z', 'launch-verification'),
  ('Travel ban & legal case preliminary check', 'Check financial cases or travel bans via Dubai Police app / Smart Police Stations or UAE Public Prosecution before travelling', 'https://u.ae/en/information-and-services/passport-and-travel/before-you-travel/preliminary-checks', 'UAE Government Portal (u.ae) / Dubai Police / Public Prosecution', '2026-12-23T00:00:00Z', 'launch-verification')
ON CONFLICT (topic) DO NOTHING;

-- 8. Platinum VIP Waiting List (no public read; server insert only)
CREATE TABLE IF NOT EXISTS public.platinum_waitlist (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  email text NOT NULL UNIQUE,
  phone text NOT NULL,
  location_status text NOT NULL CHECK (location_status IN ('inside_uae', 'outside_uae')),
  interests text[] NOT NULL DEFAULT '{}',
  consent boolean NOT NULL DEFAULT false,
  confirmed boolean NOT NULL DEFAULT false,
  confirm_token text,
  source text NOT NULL DEFAULT 'web',
  ip_hash text,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- 9. Versioned Terms & Fair-Use acceptances
CREATE TABLE IF NOT EXISTS public.terms_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  terms_version text NOT NULL,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  ip_hash text,
  UNIQUE (user_id, terms_version)
);

-- ============================================================================
-- ROW LEVEL SECURITY (RLS) POLICIES
-- Users read ONLY their own rows. plan_config & guide_facts are read-only to
-- clients. platinum_waitlist has NO public read. ALL writes are service-role only.
-- ============================================================================

ALTER TABLE public.plan_config ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_counters ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usage_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mock_interviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.credit_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ai_cost_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.guide_facts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platinum_waitlist ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.terms_acceptances ENABLE ROW LEVEL SECURITY;

-- plan_config: public read-only
DROP POLICY IF EXISTS plan_config_read_all ON public.plan_config;
CREATE POLICY plan_config_read_all ON public.plan_config FOR SELECT USING (true);

-- guide_facts: public read-only
DROP POLICY IF EXISTS guide_facts_read_all ON public.guide_facts;
CREATE POLICY guide_facts_read_all ON public.guide_facts FOR SELECT USING (true);

-- usage_counters: users read own only
DROP POLICY IF EXISTS usage_counters_select_own ON public.usage_counters;
CREATE POLICY usage_counters_select_own ON public.usage_counters FOR SELECT USING (auth.uid() = user_id);

-- usage_events: users read own only
DROP POLICY IF EXISTS usage_events_select_own ON public.usage_events;
CREATE POLICY usage_events_select_own ON public.usage_events FOR SELECT USING (auth.uid() = user_id);

-- mock_interviews: users read own only
DROP POLICY IF EXISTS mock_interviews_select_own ON public.mock_interviews;
CREATE POLICY mock_interviews_select_own ON public.mock_interviews FOR SELECT USING (auth.uid() = user_id);

-- credit_balances: users read own only
DROP POLICY IF EXISTS credit_balances_select_own ON public.credit_balances;
CREATE POLICY credit_balances_select_own ON public.credit_balances FOR SELECT USING (auth.uid() = user_id);

-- credit_purchases: users read own only
DROP POLICY IF EXISTS credit_purchases_select_own ON public.credit_purchases;
CREATE POLICY credit_purchases_select_own ON public.credit_purchases FOR SELECT USING (auth.uid() = user_id);

-- terms_acceptances: users read own only
DROP POLICY IF EXISTS terms_acceptances_select_own ON public.terms_acceptances;
CREATE POLICY terms_acceptances_select_own ON public.terms_acceptances FOR SELECT USING (auth.uid() = user_id);

-- ai_cost_ledger & platinum_waitlist: NO client SELECT/INSERT/UPDATE/DELETE policies (service role only)
