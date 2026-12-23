-- VA Claim Navigator — Row-Level Security policies (Supabase Postgres)
-- Apply AFTER migrations, against the STAGING database only.
--   psql "<staging DIRECT connection>" -f migrations/supabase/rls-policies.sql
--
-- Model: users.id == auth.uid(). User-owned tables carry user_id -> users.id.
-- The SECRET key (service role) BYPASSES RLS for admin/service operations.
-- Ordinary per-user requests run under the user's JWT and are confined to their own rows.

-- Helper note: Supabase exposes the authenticated user id as auth.uid().

-- 1) users: a user can see/update only their own row.
alter table public.users enable row level security;
drop policy if exists users_select_own on public.users;
create policy users_select_own on public.users for select using (id = auth.uid()::text);
drop policy if exists users_update_own on public.users;
create policy users_update_own on public.users for update using (id = auth.uid()::text);

-- 2) user-owned tables: full CRUD limited to rows where user_id = auth.uid().
do $$
declare t text;
begin
  foreach t in array array[
    'service_history','medical_conditions','claims','appeals',
    'lay_statements','buddy_statements','documents','consultations','referrals'
  ]
  loop
    execute format('alter table public.%I enable row level security;', t);
    execute format('drop policy if exists %I_sel on public.%I;', t, t);
    execute format('create policy %I_sel on public.%I for select using (user_id = auth.uid()::text);', t, t);
    execute format('drop policy if exists %I_ins on public.%I;', t, t);
    execute format('create policy %I_ins on public.%I for insert with check (user_id = auth.uid()::text);', t, t);
    execute format('drop policy if exists %I_upd on public.%I;', t, t);
    execute format('create policy %I_upd on public.%I for update using (user_id = auth.uid()::text);', t, t);
    execute format('drop policy if exists %I_del on public.%I;', t, t);
    execute format('create policy %I_del on public.%I for delete using (user_id = auth.uid()::text);', t, t);
  end loop;
end $$;

-- 3) site_stats: global/aggregate — no per-user policy. With RLS enabled and no
--    policy, ordinary users get NO access; only the service role (secret key) reads/writes it.
alter table public.site_stats enable row level security;

-- 4) Storage (uploads bucket) RLS is configured in the Supabase dashboard / storage schema:
--    restrict objects to the owning user's prefix (name like 'u/' || auth.uid() || '/%').
--    The server uses the secret key for admin storage ops; user-scoped reads use the user JWT.
