-- VA Claim Navigator — STAGING permission repair (Supabase Data API role grants)
-- ============================================================================================
-- WHY: Supabase exposes public-schema tables through PostgREST using the Postgres roles
--   service_role (secret key; BYPASSRLS) and authenticated (user JWT). RLS policies only gate
--   WHICH ROWS a role may touch — the role must ALSO hold table-level privileges (GRANTs). Tables
--   created outside the dashboard (e.g. by the session-pooler "postgres.<ref>" user during our
--   atomic migration) do NOT automatically receive these grants, so every API query fails with
--   "permission denied for table ...", including service_role admin reads.
--
-- WHAT: Explicit, least-privilege grants. STAGING ONLY. Idempotent and transactional — safe to
--   re-run; a failure rolls everything back. Preserves ALL RLS policies and the column-level
--   restrictions in rls-policies.sql (it does NOT grant broad INSERT/UPDATE on users or referrals).
--
-- DOES NOT: drop/reset tables, alter data, disable RLS, or touch auth.users / storage.
-- Apply to the EXISTING staging DB via the guarded runner (npm run staging:repair-perms) or psql.
-- ============================================================================================

-- ─── read-only privilege diagnostics (BEFORE) ───────────────────────────────
select 'BEFORE' as phase, grantee, table_name, string_agg(privilege_type, ',' order by privilege_type) as privs
from information_schema.role_table_grants
where table_schema = 'public' and grantee in ('service_role','authenticated','anon')
group by grantee, table_name order by grantee, table_name;

begin;

-- (single source of truth; the guarded runner executes exactly the lines between the markers)
-- __GRANTS_BEGIN__
-- Strip inherited/default privileges we never want. New Supabase/Postgres schemas grant
-- REFERENCES/TRIGGER/TRUNCATE (and more) to PUBLIC and the API roles by default; remove them so
-- only the explicit least-privilege grants below remain. Revoke PUBLIC explicitly (not just anon).
revoke all on all tables in schema public from public;
revoke all on all tables in schema public from anon;
revoke references, trigger, truncate on all tables in schema public from authenticated;

-- Schema usage: required for any Data API access. service_role + authenticated only (NOT anon).
grant usage on schema public to service_role;
grant usage on schema public to authenticated;

-- service_role (secret key): full administrative access to all current + future objects.
grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;

-- authenticated: LEAST privilege. RLS still confines rows; column grants (below/rls-policies.sql)
-- still confine columns. Full CRUD only on the straightforward user-owned + claim-child tables:
grant select, insert, update, delete on public.service_history   to authenticated;
grant select, insert, update, delete on public.medical_conditions to authenticated;
grant select, insert, update, delete on public.claims            to authenticated;
grant select, insert, update, delete on public.consultations     to authenticated;
grant select, insert, update, delete on public.lay_statements    to authenticated;
grant select, insert, update, delete on public.buddy_statements  to authenticated;
grant select, insert, update, delete on public.documents         to authenticated;
grant select, insert, update, delete on public.appeals           to authenticated;

-- users: SELECT only (own row via RLS). UPDATE is COLUMN-restricted in rls-policies.sql; INSERT and
-- DELETE stay revoked so users cannot create/delete account rows or edit privileged columns.
grant select on public.users to authenticated;

-- referrals: SELECT + DELETE for the referrer (RLS-scoped). INSERT and UPDATE are COLUMN-restricted
-- in rls-policies.sql (reward_amount / reward_paid_at / status / converted_at remain service-only).
grant select, delete on public.referrals to authenticated;

-- site_stats: service-role only — authenticated gets NOTHING.
revoke all on public.site_stats from authenticated;

-- anon / PUBLIC: no access to application data.
revoke all on all tables in schema public from anon;

-- __GRANTS_END__

commit;

-- ─── read-only privilege diagnostics (AFTER) ────────────────────────────────
select 'AFTER' as phase, grantee, table_name, string_agg(privilege_type, ',' order by privilege_type) as privs
from information_schema.role_table_grants
where table_schema = 'public' and grantee in ('service_role','authenticated','anon')
group by grantee, table_name order by grantee, table_name;
