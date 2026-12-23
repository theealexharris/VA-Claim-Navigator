# VA Claim Navigator — Staging Shutdown Checkpoint & Resume

> Purpose: a durable record so development can pause and resume later without losing progress.
> Secrets are referenced by **name only** — no values live in this repo. Production is never touched.

## Current state (as of this checkpoint)
- **Dev branch:** `claude/vcn-modernization-1797979802` (all work here; never on `main`).
- **Production:** `main` is untouched. No deploy, merge, or PR has been made.
- **Supabase staging project ref:** `rtjzjlpbrvzfnnhbqyej` (synthetic data only).
- **Done on staging:** 11 tables migrated (atomic schema+RLS), RLS enabled on all 11, private
  `uploads` bucket created, two synthetic Auth accounts seeded (auth.id == public.users.id).
- **Verified by owner:**
  - **Data API permission repair** (`npm run staging:repair-perms`) — **SUCCESSFUL**.
  - **Live customer-isolation suite** (`npm run test:isolation`) — **ALL PASS**.
  - Client build, local Supabase server startup, owner-only staging lock, both synthetic users
    authenticating through the real app — all SUCCESSFUL.
- **Pending (owner to confirm):**
  - **Live document-isolation suite** (`npm run test:docs`): endpoint mismatch fixed
    (`/api/uploads/request-url`), fail-closed Supabase upload, and the owner-delete 404 fixed
    (snake_case→camelCase read mapping so `existing.userId` ownership checks resolve). Mapping audited
    and applied to all single-record getters feeding `.userId` checks (documents, claims, lay/buddy
    statements, appeals, consultations); users/referrals left untouched (special handling). Awaiting a
    clean owner re-run (expected 13/13).
  - Go/no-go staging readiness sign-off.

## External integrations — INACTIVE in staging (verified)
All gated off; staging sets none of the activating credentials:
- **Stripe:** requires `STRIPE_SECRET_KEY`/`STRIPE_PUBLISHABLE_KEY`/`STRIPE_WEBHOOK_SECRET` — unset.
- **GoHighLevel:** `isGhlEnabled()` requires `GHL_ENABLED="true"` + `GHL_API_KEY` + `GHL_LOCATION_ID` — unset.
- **Email:** Supabase `createUser({ email_confirm: true })` provisions confirmed accounts WITHOUT
  sending mail; no SMTP/transactional email is configured.
- **AI engine:** routed through the Insforge client, which is unconfigured under
  `BACKEND_PROVIDER=supabase`, so no external AI calls occur in staging.
- **Analytics (GA/Meta pixel):** hardcoded in `client/index.html`, so they are stripped at BUILD time
  by the `disable-analytics` Vite plugin when `VITE_DISABLE_ANALYTICS=true` (set in the staging build).
  Verified: staging build emits 0 GA / 0 Meta / 0 noscript-pixel references; production build (flag
  unset) preserves them unchanged. Set `VITE_DISABLE_ANALYTICS=true` in the Render staging build env.

## Upload / temp-file hardening (staging)
- Supabase uploads **require authentication** — missing or invalid token → 401 (no bytes persisted);
  storage error → 502. No anonymous/no-token local-temp fallback for persistent storage.
- Successful uploads persist to the owner-namespaced `u/<id>/` bucket path and the local temp copy is
  **deleted**; the response `objectPath` is the namespaced, ownership-checked key.
- `/objects` in Supabase mode serves ONLY `u/<self>/` namespaced bucket objects (401/403 otherwise);
  non-namespaced temp paths are never served (404), closing cross-user access via guessed paths.

## Render configuration (preserve — names only, set values in Render's secret store)
Runtime web service (staging), Health Check Path `/healthz`, branch = dev branch above:
`BACKEND_PROVIDER=supabase`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `SUPABASE_PUBLISHABLE_KEY`,
`VITE_DISABLE_ANALYTICS=true` (build env),
`SUPABASE_JWKS_URL`, `DATABASE_URL` (transaction pooler **6543**), `SESSION_SECRET`,
`REGULATORY_ADMIN_EMAILS`, `STAGING_LOCK_USER`, `STAGING_LOCK_PASSWORD`,
`PUBLIC_REGISTRATION=closed`, `NODE_EXTRA_CA_CERTS=/etc/secrets/supabase-ca.crt` (+ Secret File
`supabase-ca.crt`). `STRIPE_*` and `GHL_*` remain **unset**. See `.env.staging.example` and
`STAGING-INITIALIZATION.md` for the authoritative list and the TLS Secret File steps.

## To resume later
1. In `C:\Users\Alex Harris\VA-Claim-Navigator-staging-local`: fast-forward only (protects any local
   changes — never discards them):
   ```powershell
   Set-Location "C:\Users\Alex Harris\VA-Claim-Navigator-staging-local"
   git checkout claude/vcn-modernization-1797979802
   git pull --ff-only origin claude/vcn-modernization-1797979802
   npm install
   ```
   If `--ff-only` is rejected, you have local commits/edits — reconcile them deliberately rather than
   resetting.
2. Re-enter session credentials securely (STAGING-INITIALIZATION.md §3) — never stored on disk.
3. If API queries return `permission denied`, run `npm run staging:repair-perms` (idempotent).
4. Run offline suites (`npm run test:guards|test:rls|test:atomic|test:perms|test:providers`), then
   the live `npm run test:isolation` and `npm run test:docs`.
5. Do **not** migrate, reseed, deploy, merge, or touch production without explicit authorization.

## Safety invariants (unchanged)
Pricing/Stripe/billing/checkout/GoHighLevel untouched and inactive; all IP preserved; no customer
or production data imported; no additional paid resources.
