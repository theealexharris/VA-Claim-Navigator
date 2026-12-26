-- ============================================================================
-- Migration (PREPARED — NOT APPLIED): durable Stripe webhook event ledger (M6 Part 1)
-- Apply only after separate owner authorization, against STAGING first.
--   psql "<staging session-pooler 5432>" -f migrations/0002_stripe_webhook_events.sql
--
-- Purpose: make webhook idempotency durable and multi-instance safe. A claim is an atomic INSERT
-- keyed by event_id; a PK collision means another instance/delivery already claimed it. Rows are
-- marked 'done' only after side effects commit; a failed delivery deletes its row so Stripe's retry
-- can re-claim. This table holds NO user data and is service-role only (not exposed to the Data API).
-- ============================================================================
begin;

create table if not exists public.stripe_webhook_events (
  event_id      text primary key,                 -- Stripe event id (evt_...)
  event_type    text not null,
  status        text not null default 'processing' check (status in ('processing','done')),
  claimed_at    timestamptz not null default now(),-- lease timestamp; a stale 'processing' row is re-claimable (M7 #3)
  received_at   timestamptz not null default now(),
  processed_at  timestamptz
);

-- Idempotent add for an already-created table (safe to re-run).
alter table public.stripe_webhook_events
  add column if not exists claimed_at timestamptz not null default now();

create index if not exists stripe_webhook_events_received_at_idx
  on public.stripe_webhook_events (received_at);

-- Service-role only. Do NOT grant to anon/authenticated and do NOT expose via PostgREST.
alter table public.stripe_webhook_events enable row level security;
revoke all on public.stripe_webhook_events from public, anon, authenticated;
grant all privileges on public.stripe_webhook_events to service_role;
-- No RLS policy for anon/authenticated => they can read/write nothing; service_role bypasses RLS.

commit;
