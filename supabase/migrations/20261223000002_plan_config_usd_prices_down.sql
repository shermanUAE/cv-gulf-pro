-- Rollback for 20261223000002_plan_config_usd_prices.sql
-- Removes only the USD pricing rows added by this migration.
DELETE FROM public.plan_config WHERE key IN ('credit_pack_25_price_usd', 'extra_mock_interview_usd', 'aed_per_usd');
