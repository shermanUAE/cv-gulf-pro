-- Migration: 20261223000002_plan_config_usd_prices.sql
-- Additive: PayNow settles in USD, so the launch credit pack and extra mock interview
-- prices are stored in USD. Existing rows/columns are untouched.

INSERT INTO public.plan_config (key, value_num, value_text, description) VALUES
  ('credit_pack_25_price_usd', 7.90, NULL, 'Credit pack launch price in USD sent to PayNow (29 AED at 3.6725 AED/USD)'),
  ('extra_mock_interview_usd', 2.45, NULL, 'Extra mock interview price in USD sent to PayNow (9 AED at 3.6725 AED/USD)'),
  ('aed_per_usd', 3.6725, NULL, 'AED/USD peg used for USD conversion')
ON CONFLICT (key) DO NOTHING;
