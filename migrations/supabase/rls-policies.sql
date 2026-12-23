-- VA Claim Navigator — Row-Level Security + privilege lockdown (Supabase Postgres)
-- STAGING ONLY. Idempotent and ATOMIC: the entire script runs in one transaction, so a
-- failure rolls everything back — no table is ever left with RLS enabled but no policy.
-- Applied automatically by the migrate runner (server/supabase/migrate.ts) right after the
-- schema migration, so tables never exist un-protected in a completed run. May also be run
-- manually:  psql "<staging session-pooler 5432>" -f migrations/supabase/rls-policies.sql
--
-- Model: users.id == auth.uid(). The SECRET key (service_role) BYPASSES RLS for service ops.
-- Ordinary requests run under the user's JWT (role=authenticated) and are confined to their
-- own rows AND their own columns.

begin;

-- ─── Supabase Data API role grants (REQUIRED) ───────────────────────────────
-- RLS gates rows, but the PostgREST roles still need table-level privileges. Without these, every
-- API query fails with "permission denied" — including service_role admin reads. Least-privilege:
-- service_role (secret key) gets full admin; authenticated gets only what the app needs; anon none.
-- First strip inherited/default privileges (PUBLIC + API roles get REFERENCES/TRIGGER/TRUNCATE etc.
-- by default) so only the explicit least-privilege grants below remain.
revoke all on all tables in schema public from public;
revoke all on all tables in schema public from anon;
revoke references, trigger, truncate on all tables in schema public from authenticated;

grant usage on schema public to service_role;
grant usage on schema public to authenticated;

grant all privileges on all tables in schema public to service_role;
grant all privileges on all sequences in schema public to service_role;
alter default privileges in schema public grant all on tables to service_role;
alter default privileges in schema public grant all on sequences to service_role;

-- authenticated CRUD on straightforward user-owned + claim-child tables (RLS confines rows):
grant select, insert, update, delete on public.service_history   to authenticated;
grant select, insert, update, delete on public.medical_conditions to authenticated;
grant select, insert, update, delete on public.claims            to authenticated;
grant select, insert, update, delete on public.consultations     to authenticated;
grant select, insert, update, delete on public.lay_statements    to authenticated;
grant select, insert, update, delete on public.buddy_statements  to authenticated;
grant select, insert, update, delete on public.documents         to authenticated;
grant select, insert, update, delete on public.appeals           to authenticated;
-- users: SELECT only (UPDATE is column-restricted below; INSERT/DELETE stay revoked).
grant select on public.users to authenticated;
-- referrals: SELECT + DELETE (INSERT/UPDATE are column-restricted below).
grant select, delete on public.referrals to authenticated;
-- anon / PUBLIC: no access to application data.
revoke all on all tables in schema public from anon;

-- ─── users: own-row RLS + COLUMN-LEVEL privilege lockdown ────────────────────
alter table public.users enable row level security;

drop policy if exists users_select_own on public.users;
create policy users_select_own on public.users
  for select to authenticated using (id = auth.uid()::text);

drop policy if exists users_update_own on public.users;
create policy users_update_own on public.users
  for update to authenticated using (id = auth.uid()::text) with check (id = auth.uid()::text);
-- No INSERT/DELETE policy for authenticated: account provisioning/removal is service-role only.

-- Column-level privilege protection. RLS limits WHICH ROWS; these grants limit WHICH COLUMNS
-- an authenticated user may modify. Privileged fields (role, subscription_tier, stripe_*,
-- supplemental_statements_*, password, email, id, created_at) are intentionally NOT granted,
-- so an ordinary user can NEVER escalate role, change their plan, or alter payment identifiers.
revoke insert, update, delete on public.users from authenticated;
grant update (
  first_name, last_name, phone, address, city, state, zip_code,
  avatar_url, va_id, va_file_number, ssn, two_factor_enabled, profile_completed
) on public.users to authenticated;

-- ─── Simple user-owned tables: full CRUD confined to user_id = auth.uid() ─────
do $$
declare t text;
begin
  foreach t in array array[
    'service_history','medical_conditions','claims','consultations'
  ]
  loop
    execute format('alter table public.%I enable row level security;', t);
    execute format('drop policy if exists %I_sel on public.%I;', t, t);
    execute format('create policy %I_sel on public.%I for select to authenticated using (user_id = auth.uid()::text);', t, t);
    execute format('drop policy if exists %I_ins on public.%I;', t, t);
    execute format('create policy %I_ins on public.%I for insert to authenticated with check (user_id = auth.uid()::text);', t, t);
    execute format('drop policy if exists %I_upd on public.%I;', t, t);
    execute format('create policy %I_upd on public.%I for update to authenticated using (user_id = auth.uid()::text) with check (user_id = auth.uid()::text);', t, t);
    execute format('drop policy if exists %I_del on public.%I;', t, t);
    execute format('create policy %I_del on public.%I for delete to authenticated using (user_id = auth.uid()::text);', t, t);
  end loop;
end $$;

-- ─── Child tables with claim_id: own rows AND the claim must belong to the user ─
-- Prevents a user from attaching a row to ANOTHER user's claim (cross-user claim relationship).
do $$
declare t text;
declare claim_ok text := '(claim_id is null or exists (select 1 from public.claims c where c.id = claim_id and c.user_id = auth.uid()::text))';
begin
  foreach t in array array['lay_statements','buddy_statements','documents','appeals']
  loop
    execute format('alter table public.%I enable row level security;', t);
    execute format('drop policy if exists %I_sel on public.%I;', t, t);
    execute format('create policy %I_sel on public.%I for select to authenticated using (user_id = auth.uid()::text);', t, t);
    execute format('drop policy if exists %I_ins on public.%I;', t, t);
    execute format('create policy %I_ins on public.%I for insert to authenticated with check (user_id = auth.uid()::text and %s);', t, t, claim_ok);
    execute format('drop policy if exists %I_upd on public.%I;', t, t);
    execute format('create policy %I_upd on public.%I for update to authenticated using (user_id = auth.uid()::text) with check (user_id = auth.uid()::text and %s);', t, t, claim_ok);
    execute format('drop policy if exists %I_del on public.%I;', t, t);
    execute format('create policy %I_del on public.%I for delete to authenticated using (user_id = auth.uid()::text);', t, t);
  end loop;
end $$;

-- ─── referrals: owner is referrer_id (NOT user_id). Referred user may read their own. ─
alter table public.referrals enable row level security;
drop policy if exists referrals_sel on public.referrals;
create policy referrals_sel on public.referrals
  for select to authenticated using (referrer_id = auth.uid()::text or referred_user_id = auth.uid()::text);
drop policy if exists referrals_ins on public.referrals;
create policy referrals_ins on public.referrals
  for insert to authenticated with check (referrer_id = auth.uid()::text);
drop policy if exists referrals_upd on public.referrals;
create policy referrals_upd on public.referrals
  for update to authenticated using (referrer_id = auth.uid()::text) with check (referrer_id = auth.uid()::text);
drop policy if exists referrals_del on public.referrals;
create policy referrals_del on public.referrals
  for delete to authenticated using (referrer_id = auth.uid()::text);

-- COLUMN-LEVEL lockdown (UPDATE): reward_amount, reward_paid_at, status, converted_at, referral_code,
-- referrer_id, referred_user_id are service-role only. An authenticated referrer may update ONLY
-- referred_email on their own rows — they cannot grant themselves rewards or flip status to rewarded.
revoke update on public.referrals from authenticated;
grant update (referred_email) on public.referrals to authenticated;

-- COLUMN-LEVEL lockdown (INSERT): a referrer creating a referral may supply ONLY referrer_id,
-- referral_code, referred_email, referred_user_id. reward_amount / reward_paid_at / status /
-- converted_at are service-role only and fall back to their column defaults — so a user cannot
-- assign themselves a reward amount, payment date, or "rewarded" status at creation time.
revoke insert on public.referrals from authenticated;
grant insert (referrer_id, referral_code, referred_email, referred_user_id) on public.referrals to authenticated;

-- ─── site_stats: aggregate; RLS on, NO policy -> service role only ────────────
alter table public.site_stats enable row level security;
revoke insert, update, delete, select on public.site_stats from authenticated;

commit;
