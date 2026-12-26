-- ============================================================================
-- ROLLBACK (PREPARED — NOT APPLIED) for 0003_affiliates.sql
-- WARNING: affiliate accounts/clicks/referrals are OPERATIONAL business records. Only run this rollback
-- BEFORE any real affiliate data has been migrated into these tables (i.e. to undo a failed staging
-- apply). If real data is present, EXPORT (encrypted backup) first — see the production data
-- preservation plan. Run against STAGING only, after owner authorization.
-- ============================================================================
begin;
drop table if exists public.affiliate_referrals;
drop table if exists public.affiliate_clicks;
drop table if exists public.affiliates;
commit;
