-- ============================================================================
-- Migration (PREPARED — NOT APPLIED): durable affiliate persistence (M6 Part 2)
-- Apply only after separate owner authorization, against STAGING first.
--   psql "<staging session-pooler 5432>" -f migrations/0003_affiliates.sql
--
-- Replaces the ephemeral local JSON store (server/affiliateStore.ts → .vcn-data/affiliates.json),
-- which does NOT survive Render restarts/suspension/redeploys, with durable Postgres tables. Affiliate
-- accounts, click records, and referral conversions/commissions are operational business records that
-- must persist. Data maps 1:1 from the JSON shapes (see server/affiliate/affiliateRepo.ts).
--
-- Access model: these are service-managed records (the affiliate program runs server-side via the
-- service-role key). Not exposed to the end-user Data API; affiliate auth is handled by the app, not
-- Supabase Auth, so no user-JWT RLS policy is granted here.
-- ============================================================================
begin;

create table if not exists public.affiliates (
  id            varchar primary key default gen_random_uuid(),
  code          text not null unique,            -- public referral code (uppercased)
  first_name    text not null,
  last_name     text not null,
  email         text not null unique,            -- stored lowercase
  password_hash text not null,                   -- scrypt hash (hex)
  salt          text not null,                   -- hex
  phone         text,
  website       text,
  promo_method  text,
  paypal_email  text,
  bank_account  text,
  created_at    timestamptz not null default now()
);

create table if not exists public.affiliate_clicks (
  id        bigserial primary key,
  code      text not null,                        -- affiliate code (uppercased)
  clicked_at timestamptz not null default now()
);
create index if not exists affiliate_clicks_code_idx on public.affiliate_clicks (code);

create table if not exists public.affiliate_referrals (
  id            varchar primary key default gen_random_uuid(),
  affiliate_id  varchar not null references public.affiliates(id) on delete cascade,
  code          text not null,
  email_masked  text not null,                    -- store ONLY the masked form (privacy)
  status          text not null default 'subscribed' check (status in ('pending','subscribed','cancelled')),
  joined_date     timestamptz not null default now(),
  monthly_earn    numeric(12,2) not null default 0, -- affiliate commission on this referral
  source_event_id text unique                       -- Stripe event id; enforces conversion idempotency (M7 #3)
);
create index if not exists affiliate_referrals_affiliate_idx on public.affiliate_referrals (affiliate_id);

-- Idempotent add for an already-created table (safe to re-run).
alter table public.affiliate_referrals
  add column if not exists source_event_id text;
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'affiliate_referrals_source_event_id_key') then
    alter table public.affiliate_referrals add constraint affiliate_referrals_source_event_id_key unique (source_event_id);
  end if;
end $$;

-- Service-role only; not exposed to the Data API (affiliate program is server-managed).
alter table public.affiliates          enable row level security;
alter table public.affiliate_clicks    enable row level security;
alter table public.affiliate_referrals enable row level security;
revoke all on public.affiliates, public.affiliate_clicks, public.affiliate_referrals from public, anon, authenticated;
grant all privileges on public.affiliates, public.affiliate_clicks, public.affiliate_referrals to service_role;
grant usage, select on all sequences in schema public to service_role;

commit;
