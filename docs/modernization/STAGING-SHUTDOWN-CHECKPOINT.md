# VA Claim Navigator — Staging Shutdown Checkpoint & Resume

> Purpose: a durable record so development can pause and resume later without losing progress.
> Secrets are referenced by **name only** — no values live in this repo. Production is never touched.

## Current state (as of this checkpoint)
- **Dev branch:** `claude/vcn-modernization-1797979802` (all work here; never on `main`).
- **Production:** `main` is untouched. No deploy, merge, or PR has been made.
- **Supabase staging project ref:** `rtjzjlpbrvzfnnhbqyej` (synthetic data only).
- **Done on staging:** 11 tables migrated (atomic schema+RLS), RLS enabled on all 11, private
  `uploads` bucket created, two synthetic Auth accounts seeded (auth.id == public.users.id),
  Data API role grants applied via the permission repair.
- **Pending:** live `npm run test:isolation` and `npm run test:docs` re-run after the permission
  repair; then the go/no-go staging readiness sign-off.

## Render configuration (preserve — names only, set values in Render's secret store)
Runtime web service (staging), Health Check Path `/healthz`, branch = dev branch above:
`BACKEND_PROVIDER=supabase`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_PUBLISHABLE_KEY`,
`SUPABASE_JWKS_URL`, `DATABASE_URL` (transaction pooler **6543**), `SESSION_SECRET`,
`REGULATORY_ADMIN_EMAILS`, `STAGING_LOCK_USER`, `STAGING_LOCK_PASSWORD`,
`PUBLIC_REGISTRATION=closed`, `NODE_EXTRA_CA_CERTS=/etc/secrets/supabase-ca.crt` (+ Secret File
`supabase-ca.crt`). `STRIPE_*` and `GHL_*` remain **unset**. See `.env.staging.example` and
`STAGING-INITIALIZATION.md` for the authoritative list and the TLS Secret File steps.

## To resume later
1. In `C:\Users\Alex Harris\VA-Claim-Navigator-staging-local`: `git fetch` + `git checkout`/`reset`
   to the dev branch tip; `npm install`.
2. Re-enter session credentials securely (STAGING-INITIALIZATION.md §3) — never stored on disk.
3. If API queries return `permission denied`, run `npm run staging:repair-perms` (idempotent).
4. Run offline suites (`npm run test:guards|test:rls|test:atomic|test:perms|test:providers`), then
   the live `npm run test:isolation` and `npm run test:docs`.
5. Do **not** migrate, reseed, deploy, merge, or touch production without explicit authorization.

## Safety invariants (unchanged)
Pricing/Stripe/billing/checkout/GoHighLevel untouched and inactive; all IP preserved; no customer
or production data imported; no additional paid resources.
