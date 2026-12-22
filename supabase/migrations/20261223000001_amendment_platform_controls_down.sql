-- Rollback script for 20261223000001_amendment_platform_controls.sql
-- Safe to run when rolling back the additive amendment tables.
-- Does NOT touch any pre-existing tables or columns.

DROP TABLE IF EXISTS public.terms_acceptances;
DROP TABLE IF EXISTS public.platinum_waitlist;
DROP TABLE IF EXISTS public.guide_facts;
DROP TABLE IF EXISTS public.ai_cost_ledger;
DROP TABLE IF EXISTS public.credit_purchases;
DROP TABLE IF EXISTS public.credit_balances;
DROP TABLE IF EXISTS public.mock_interviews;
DROP TABLE IF EXISTS public.usage_events;
DROP TABLE IF EXISTS public.usage_counters;
DROP TABLE IF EXISTS public.plan_config;
