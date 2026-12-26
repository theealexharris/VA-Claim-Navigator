-- ============================================================================
-- ROLLBACK (PREPARED — NOT APPLIED) for 0002_stripe_webhook_events.sql
-- Removes ONLY the objects this migration added. Run against STAGING only, after owner authorization.
-- The webhook ledger holds NO customer data (only Stripe event ids + status), so dropping it is safe;
-- it will be recreated empty on re-apply. Does NOT touch any other table.
-- ============================================================================
begin;
drop table if exists public.stripe_webhook_events;
commit;
