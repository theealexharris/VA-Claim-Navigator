# VA Claim Navigator — Consolidated Staging Verification Runbook (M6 Part 6)

**Purpose:** a single, ordered procedure to verify the `claude/vcn-modernization-1797979802` build on
the EXISTING Supabase + Render staging, without repeating earlier setup. Synthetic records and mocked
external integrations only. **Nothing here is executed by development** — it is the owner-run plan.

> Prerequisites (from earlier milestones): Supabase staging project ref `rtjzjlpbrvzfnnhbqyej`; Render
> service `va-claim-navigator-staging` (suspended); staging URL
> `https://va-claim-navigator-staging.onrender.com`. Secrets are referenced BY NAME only — never echo
> values. Keep `BACKEND_PROVIDER=supabase` for staging.

## 0. Preconditions (no secrets printed)
- [ ] Confirm you are on `claude/vcn-modernization-1797979802` at the M6 checkpoint commit.
- [ ] Confirm the staging env has (names only): `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY`,
      `STAGING_SUPABASE_PROJECT_REF`, `STAGING_DB_HOST_ALLOWLIST`, `SEED_USER_PASSWORD`,
      `BACKEND_PROVIDER=supabase`. Verify with `node -e "console.log(Object.keys(process.env).filter(k=>/SUPABASE|DATABASE|STAGING|BACKEND/.test(k)))"` (prints names only).

## 1. Restore the Supabase staging project (if paused)
- [ ] In the Supabase dashboard, resume project `rtjzjlpbrvzfnnhbqyej` if paused. No schema change yet.

## 2. Back up staging data + private storage BEFORE anything
- [ ] `pg_dump` the staging DB (session pooler, port 5432) to a dated file kept off-repo.
- [ ] Export the private uploads bucket objects (Supabase Storage) to a dated backup location.
- [ ] Record row counts per table for a post-restart comparison (Step 8).

## 3. Verify credentials/config without exposing secrets
- [ ] `npm run test:guards` — confirms the staging-target guard accepts the configured identity.
- [ ] Confirm `SUPABASE_URL` host === `<ref>.supabase.co` and `DATABASE_URL` user === `postgres.<ref>`
      (the guard checks this; it prints reasons, not values).

## 4. Review + approve pending NON-DESTRUCTIVE migrations (owner approval required)
Prepared, NOT yet applied (additive only; no existing table altered):
- [ ] `migrations/0002_stripe_webhook_events.sql` — durable webhook idempotency ledger (service-role only).
- [ ] `migrations/0003_affiliates.sql` — durable affiliate accounts/clicks/referrals (service-role only).
Review each for additive-only safety, then apply to **staging only** via the session pooler. Do NOT
apply to production. (These add new tables; they do not modify or drop existing data.)

## 5. Deploy the approved commit to the EXISTING protected staging Render service
- [ ] Resume `va-claim-navigator-staging` and deploy the approved commit. Do not create new services or
      touch production. Keep staging access lock in place.

## 6. Run the full test matrix
Offline (no external calls):
- [ ] `npm run test:guards test:rls test:atomic test:providers test:perms test:analytics test:mapping
      test:adapter test:ai test:ai-content test:docengine test:stripe test:ghl test:email
      test:affiliate-repo test:phase2` ; `npx tsx server/regulatory/verifyDataset.ts` ; `npm run build`.
Live (synthetic accounts only, against the resumed staging URL):
- [ ] `BASE_URL=<staging> SUPABASE_URL=... SUPABASE_SECRET_KEY=... SEED_USER_PASSWORD=...
      STAGING_SUPABASE_PROJECT_REF=... npm run test:crud` (guarded; refuses non-staging).
- [ ] `npm run test:isolation` and `npm run test:docs` (live customer-isolation + document isolation).
- [ ] Set `REQUIRE_LIVE_VERIFICATION=true` to force a hard failure if live config is missing.

## 7. Verify core flows (synthetic data)
- [ ] Upload a synthetic record → analysis returns a status (complete/partial/unsuccessful/unsupported),
      never presents failed OCR as complete; citations verified against source.
- [ ] Document generation (DOCX/PDF) produces valid files with a correct Master Evidence Index.
- [ ] Storage persistence: uploaded object is owner-namespaced; cross-user download is denied.
- [ ] Customer isolation: user B cannot read/update/delete user A's rows or files.

## 8. Verify data survives an application restart
- [ ] Restart the Render service. Re-check the row counts from Step 2 and confirm synthetic records,
      entitlements, and (if migrations applied) affiliate rows persist. Confirm the webhook ledger row
      for a replayed synthetic event prevents a double grant across the restart.

## 9. Record results + remaining production blockers
- [ ] Record pass/fail per step. Known production blockers to carry forward:
      (a) InsForge SDK transitive `zod@0.7.0` HIGH advisory — resolved only by completing InsForge
      removal; (b) durable webhook ledger + affiliate persistence require the Step-4 migrations to be
      applied and the cutover wiring enabled; (c) shared (cross-instance) AI usage accounting is still
      per-process. Do NOT claim HIPAA/production-security readiness from automated tests alone.

**Restrictions during this runbook:** synthetic records only; mock external integrations; no live
Stripe/GHL/email; no production changes; no destructive migrations.
