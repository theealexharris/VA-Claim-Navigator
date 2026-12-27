# VA Claim Navigator — Staging Shutdown Checkpoint & Resume

> ## ⚠️ MANDATORY INFRASTRUCTURE PRESERVATION DIRECTIVE (owner, 2026-12-26)
> **Do NOT remove, uninstall, disable, decommission, or delete InsForge or any existing InsForge
> dependencies, SDKs, databases, authentication services, storage resources, credentials, integrations,
> or production configurations.** Maintain **dual-backend compatibility** between InsForge and Supabase.
> Supabase staging verification continues with **synthetic data only**.
>
> InsForge must remain operational until ALL of the following, in order:
> 1. The owner authorizes the paid Supabase upgrade.
> 2. Complete production backups are created and verified.
> 3. All production data, authentication accounts, documents, and business records are successfully migrated.
> 4. Functional, security, and data-reconciliation tests pass.
> 5. Production cutover AND rollback capability are verified.
> 6. The owner SEPARATELY authorizes InsForge retirement.
>
> Do not modify production infrastructure or activate paid services as part of this directive. The
> Supabase-only path described elsewhere in these docs is PREPARATION ONLY and is NOT to be executed
> (no dynamic-import gating that drops InsForge, no `npm uninstall @insforge/sdk`, no InsForge removal)
> until step 6 is authorized.

> Purpose: a durable record so development can pause and resume later without losing progress.
> Secrets are referenced by **name only** — no values live in this repo. Production is never touched.

> **FINAL SHUTDOWN — development paused as of 2026-12-23 by the owner until explicitly resumed.**
> The Render staging service has been **manually suspended**. Do not resume, deploy, migrate, reseed,
> merge, delete resources, activate integrations, or incur costs without explicit owner authorization.

## Current state (as of this checkpoint — VERIFIED)
- **Dev branch:** `claude/vcn-modernization-1797979802` (all work here; never on `main`).
- **Tested application commit:** `f68fb753a9b015a304cb616ed65e5825b049ef84`.
- **Production:** `main` remains at `dd65bbc` — **untouched**. The production website remains live and
  was **not modified** during staging initialization. No deploy, merge, or PR was made to production.
- **Supabase staging project ref:** `rtjzjlpbrvzfnnhbqyej` (synthetic data only).
- **Staging schema/data:** **11 tables** successfully created (atomic schema+RLS), RLS policies enabled
  on all 11; private `uploads` bucket created; two synthetic Auth test accounts seeded
  (auth.id == public.users.id). All preserved.
- **Database permission repair** (`npm run staging:repair-perms`) — **SUCCESSFUL**.
- **Credential hygiene:** previously exposed credentials replaced and the **old Supabase secret key
  revoked**. (Values live only in the hosting secret store — never in this repo.)

### Verified test results (ALL PASS)
- **Live customer-isolation suite** (`npm run test:isolation`) — **ALL PASS**.
- **Live local document-isolation endpoint suite** (`npm run test:docs`) — **ALL PASS, 14 checks.**
  (Owner-delete 404 resolved via snake_case→camelCase read mapping so `existing.userId` ownership
  checks resolve; mapping audited and applied to every single-record getter feeding a `.userId`
  check — documents, claims, lay/buddy statements, appeals, consultations — with users/referrals
  intentionally left untouched for their special handling. Document-record deletion is tested
  distinctly from physical storage-object deletion.)
- **Local build with analytics disabled** (`VITE_DISABLE_ANALYTICS=true`) — **verified**: 0 GA / 0
  Meta Pixel / 0 noscript-pixel references in the staging build; production build (flag unset)
  preserves tracking unchanged.
- **Offline gate** (tsc, guards, rls-schema, atomic, providers, perms, analytics, mapping, dataset,
  phase2) — **ALL PASS**.

### Deployed staging service (Render) — VERIFIED, then SUSPENDED
- **URL:** https://va-claim-navigator-staging.onrender.com
- **Deploy:** **SUCCESSFUL**, Free instance, **Ohio region**, **auto-deploy disabled**.
- **Build command:** `npm ci --include=dev && npm run build`
- **Start command:** `npm run start`
- **Remote verification:** health check `/healthz` → **200**; unauthorized website access → **401**;
  unauthorized API access → **401**.
- **Current status:** **manually suspended.** Environment variables and the SSL/TLS certificate
  (Supabase CA Secret File) are **preserved remotely** — no re-entry of credentials needed to resume.

## Phase II progress
- **Milestone 1 (assessment)** — complete. See `PHASE-II-MILESTONE-1-ASSESSMENT.md` (recovery,
  InsForge dependency matrix, blockers). Decisions recorded: AI = Anthropic primary / OpenAI secondary
  / mock provider (no paid activation without approval).
- **Milestone 2 (Supabase functional completion)** — complete. See `PHASE-II-MILESTONE-2-REPORT.md`.
  Fixed a systemic field-mapping defect: `create`/`update` for the eight veteran-data tables sent
  camelCase keys to snake_case columns (writes would fail), and list/create/update returned raw
  snake_case (client saw undefined fields). Added bidirectional mapping (`keysToSnake` +
  `rowToCamel`/`rowsToCamel`) across those tables; users/referrals/Stripe/supplemental/site_stats keep
  their bespoke mappers. New offline regression: `test:mapping` (8) and `test:adapter` (25, end-to-end).
  Full offline gate + client build green. No DB/deploy/AI/Stripe/GHL/email/analytics change.
- **Milestone 2 finalize** — complete. Corrected review-identified fixtures (service_history,
  consultations); expanded `test:adapter` to all 8 tables (25 checks); added guarded live CRUD suite
  `test:crud` (PENDING-by-default, synthetic only, scoped cleanup, no auto perm-repair).
- **Milestone 3 (independent AI architecture)** — complete. See `PHASE-II-MILESTONE-3-REPORT.md`. New
  `server/ai/` provider abstraction: Anthropic (primary) / OpenAI (secondary) / mock / disabled;
  InsForge AI no longer mandatory in Supabase mode (fails closed when unset). `ai-service.ts` routes
  its single low-level call through `aiComplete()` — all six `/api/ai/*` features preserved; prompts/
  regulatory data/templates untouched. Controls: timeout, bounded same-provider retry, rate limit,
  token budget, maxTokens cap, output validation, redacted logging. Cross-provider failover OFF.
  Medical-record analysis now requires auth. `test:ai` (17) all pass; full offline gate + build green.
  No real AI key, no external AI call, no DB/deploy/Stripe/GHL/email/analytics change.
- **Next:** Milestone 4 (document-engine validation) — **held for owner authorization.**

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

## Outstanding work (for a future, owner-authorized session)
1. **Full authenticated testing on the DEPLOYED staging service following credential rotation.** The
   live isolation/document suites verified to date ran against a LOCAL Supabase-mode server. Re-run the
   authenticated end-to-end flows (login, upload, document generation, isolation, deletion) against the
   remote Render URL once the service is resumed and the rotated credentials are confirmed live.
2. **Remaining dependency vulnerabilities.** The audit reduced 37 → 9. The residual 9 are not yet
   resolved (deferred as they require upstream/transitive upgrades); review and remediate before any
   production-readiness decision. Re-run `npm audit` for the current count.
3. **Production-readiness requirements (not yet met — staging is NOT production):**
   - Replace synthetic seed data/accounts with a real onboarding path; keep `PUBLIC_REGISTRATION`
     policy deliberate.
   - Decide analytics posture for any non-staging environment (`VITE_DISABLE_ANALYTICS`).
   - Review the owner-only staging lock vs. the intended production auth model.
   - Confirm Stripe/GoHighLevel/email/AI-engine activation plan (all intentionally INACTIVE now).
   - Load/performance validation beyond the Free Render instance; move off Free tier for real traffic.
4. **Unresolved functional limitations in staging:**
   - AI engine is unconfigured under `BACKEND_PROVIDER=supabase`, so AI-dependent flows are inert.
   - No transactional email (confirmations are provisioned without sending mail).
   - Document engine runs, but AI-assisted generation paths depend on the inactive AI engine.

## To resume later (step-by-step)
1. **Restore Supabase if paused.** In the Supabase dashboard, confirm project `rtjzjlpbrvzfnnhbqyej`
   is active (un-pause if the free project was auto-paused). Verify the `uploads` bucket, the 11 tables,
   and the synthetic Auth accounts are intact. Do **not** migrate or reseed.
2. **Resume the existing Render staging service when authorized.** Resume the suspended service (do not
   recreate it) so the preserved env vars and SSL Secret File carry over — no credential re-entry. Keep
   auto-deploy **disabled**; deploy manually from `claude/vcn-modernization-1797979802` if needed. Build
   command `npm ci --include=dev && npm run build`, start command `npm run start`.
3. **Confirm credentials.** Verify the rotated Supabase secret/publishable keys and `DATABASE_URL`
   (transaction pooler **6543**) are the current, un-revoked values in Render's secret store. Never
   paste values into the repo, logs, or chat.
4. **Local checkout refresh** (`C:\Users\Alex Harris\VA-Claim-Navigator-staging-local`) — fast-forward
   only (protects local changes; never discards them):
   ```powershell
   Set-Location "C:\Users\Alex Harris\VA-Claim-Navigator-staging-local"
   git checkout claude/vcn-modernization-1797979802
   git pull --ff-only origin claude/vcn-modernization-1797979802
   npm install
   ```
   If `--ff-only` is rejected, you have local commits/edits — reconcile them deliberately, don't reset.
5. **Run verification tests.** If API queries return `permission denied`, run
   `npm run staging:repair-perms` (idempotent). Then offline suites
   (`npm run test:guards|test:rls|test:atomic|test:perms|test:providers|test:analytics|test:mapping`),
   then the live `npm run test:isolation` and `npm run test:docs` (expect 14 checks), then the
   authenticated end-to-end flows against the resumed remote URL (Outstanding work #1).
6. Do **not** migrate, reseed, deploy to production, merge, delete resources, activate integrations, or
   incur costs without explicit owner authorization.

## Milestone 4 (2026-12-25) — Document-engine validation & M3 corrections
All 10 Milestone-3 findings corrected; document engine validated offline with synthetic fixtures and
mocked transports (no external AI calls). New AI content-translation layer (`server/ai/content.ts`) and
provider serialization test (`test:ai-content`); real abort-based cancellation; `AI_MAX_RETRIES=0`
honored; strengthened budget/concurrency accounting; new `test:docengine`; tightened live-test
safeguards (`REQUIRE_LIVE_VERIFICATION=true` makes a required live gate fail hard). Offline gate all
PASS (tsc 0; ai 21, ai-content 4, docengine 8, adapter 25, mapping 8, providers 11, phase2, verifyDataset,
build OK); live suites PENDING. See `PHASE-II-MILESTONE-4-REPORT.md`.

**Known gap:** scanned-PDF OCR still depends on the InsForge `fileParser`; text-layer PDFs, images, DOCX
and pre-extracted text work provider-neutrally.

When resuming live verification, also run `npm run test:crud` (synthetic accounts only) with staging
credentials; it is guarded and refuses non-staging targets.

## Milestone 5 (2026-12-25) — Business integrations + document-engine gaps
Document engine finished: independent provider-native scanned-PDF OCR (no mandatory InsForge),
objectPath precedence in ClaimBuilder, strict diagnosis rejection, analysis status
(complete/partial/unsuccessful/unsupported), citation verification against source text, final logging
audit. Stripe webhook made provider-neutral + idempotent (duplicate-safe) with failed-payment
handling; checkout derives tier from priceId (blocks unauthorized upgrades). GoHighLevel data
minimization hardened (nested keys + tag values; whitelist-only). Independent transactional email
template module added (inert until SMTP configured; Supabase auth stays primary). New offline suites:
test:docengine (11), test:stripe (8), test:ghl (14), test:email (15), test:ai-content (4). Full gate
all PASS (tsc 0; build OK); live suites PENDING. See `PHASE-II-MILESTONE-5-REPORT.md`.

**Integration activation (future, owner-authorized):** Stripe `STRIPE_WEBHOOK_SECRET` + price IDs;
GoHighLevel `GHL_ENABLED/GHL_API_KEY/GHL_LOCATION_ID`; email `SMTP_HOST/PORT/SECURE/USER/PASS/FROM` —
all documented in `.env.staging.example`. None activated.

## Milestone 6 (2026-12-26) — Security, performance, dependencies, persistence
Stripe webhook hardened: durable ledger abstraction (claim→commit→release; prepared Supabase impl),
atomic processing with retry-on-failure (5xx), tier derived from actual subscribed price (no
Deluxe/Business downgrade), payment-completion gate, server-derived add-on/tier, ownership checks.
Persistence audit: only the affiliate store (file) and webhook ledger (memory) were ephemeral; the
committed `.vcn-data/affiliates.json` was SYNTHETIC test output — untracked + gitignored; tests now
isolate `AFFILIATE_DATA_DIR`. Prepared (NOT applied) migrations `0002_stripe_webhook_events.sql` and
`0003_affiliates.sql`; provider-neutral affiliate repository added. GoHighLevel strengthened to
validated/enumerated fields + sources + tags + explicit consent. Dependency audit: safe `qs` fix
applied (overrides ^6.16.3 → 6.17.2); residuals are dev-only tooling and the provider-gated InsForge
SDK's `zod@0.7.0` (our direct zod is patched). DB pool bounded with timeouts. Consolidated staging
runbook added (`STAGING-VERIFICATION-RUNBOOK.md`). Offline gate all PASS (tsc 0; build OK); live
suites PENDING. See `PHASE-II-MILESTONE-6-REPORT.md`.

**Prepared migrations (require separate authorization, staging-first):** `migrations/0002_*`,
`migrations/0003_*` — additive, service-role-only; not applied.

## Milestone 7 (2026-12-26) — Final persistence integration + migration rehearsal (prep)
Wired the durable webhook ledger and a new provider-neutral AffiliateService into the active backend:
Supabase mode uses durable storage and REFUSES to fall back to memory/file. Webhook now has lease-based
recovery of interrupted events, idempotent conversions keyed by Stripe event id, explicit payment_status
validation, subscription ownership checked against the stored Stripe customer id, and ledger DB errors
treated as retryable (never "duplicate"); repo read errors surface (never masquerade as missing/empty).
All affiliate functions flow through the service; file backend preserves existing records/hashes/codes.
Migrations 0002/0003 extended (claimed_at, source_event_id) + rollback *.down.sql added; a guarded,
dry-run-by-default migration runner validates additive-only/transactional/staging-identity/service-role.
Added a synthetic migration rehearsal engine (dry-run, FK + checksum verification, incremental, resume,
redacted reconciliation, safe rollback). Production data preservation + InsForge-removal plan documented;
staging runbook rewritten as 14 PowerShell steps. Offline gate all PASS (tsc 0; build OK); live suites
PENDING. Migrations NOT applied; no prod/Render/integration changes. See PHASE-II-MILESTONE-7-REPORT.md
and PRODUCTION-DATA-MIGRATION-PLAN.md.

## 🛑 OFFICIAL DEVELOPMENT PAUSE (owner directive, 2026-12-25)

**Development is officially PAUSED.** No software development, coding, refactoring, debugging, feature
work, deployments, database migrations, integration activations, or infrastructure changes until the
owner (Alexander M. Harris, Pinnacle AI Consulting) explicitly authorizes resumption. This section is
documentation only; no source code, dependencies, schemas, env vars, or infrastructure were changed.

**Commit references (per directive):** owner-cited checkpoint `53bccda` (InsForge preservation directive);
last owner-tested application commit `b30f226`. **Actual current branch HEAD at this writing: `d0aa3eb`**
(owner-requested UI feature removals from `app_removals.docx` — Primary MOS/AFSC field, Deployments &
Locations, the Medical History & Conditions step, and the Personal Narrative feature; client-only,
offline gate + build passed). Branch: `claude/vcn-modernization-1797979802`.

### Owner-reported status — these are OWNER-REPORTED results, NOT independently verified here
COMPLETED (as reported by the owner):
- Modernization Milestones 1–7.
- Windows PowerShell compatibility corrections.
- Full offline regression test gate.
- Supabase additive staging migrations 0002 and 0003.
- Staging database permission and RLS verification.
- Render staging deployment.
- External security verification: 200 / 401 / 401 / 401.
- InsForge preservation directive committed at `53bccda`.
- Replacement staging secret key created and configured.
- Replacement secret key read-only verification: HTTP 200.
- Render staging health verification: HTTP 200.
- Secure local credential loading via clipboard functions.

PENDING / UNVERIFIED (not confirmed; do NOT treat as passed):
- Owner confirmation that BOTH exposed staging secret keys have been revoked.
- Owner confirmation of Render staging suspension.
- Synthetic account authentication correction.
- Latest authenticated customer-isolation testing — **NOT passed.** The latest attempt reached Supabase
  auth but returned "Invalid login credentials" for the first synthetic account.
- Latest live document-isolation testing.
- Live CRUD testing.
- Functional application verification.
- Restart and persistence testing.
- Production backup and restore verification.
- Paid Supabase upgrade.
- Production data migration and cutover.
- Final dependency remediation.
- Separate authorization for InsForge retirement.

### Security & financial restrictions in force
No secrets/passwords/tokens/API keys in docs/commits/reports/responses; no resetting synthetic account
passwords without authorization; no database repair/reseed/migration commands; no activation of paid AI
providers, CRM, payment, or email integrations; no subscription upgrades or added expense; no merge of
this branch into `main`; no InsForge removal; no production infrastructure changes. InsForge + full
dual-backend compatibility retained.

### Resume instructions (resume ONLY on explicit owner authorization)
1. **Recover state without repeating work:** `git fetch origin claude/vcn-modernization-1797979802`
   then `git reset --hard origin/claude/vcn-modernization-1797979802` (current HEAD `d0aa3eb`). If
   `node_modules` is absent: `npm install`. Milestones 1–7 are complete — do not redo them.
2. **Do NOT rotate credentials or recreate resources** unless a specific security need requires it; the
   replacement staging secret key is already created/configured per the owner report.
3. **Confirm staging credential security first:** verify (with the owner) that both previously-exposed
   staging secret keys are revoked before any live testing.
4. **Restore staging services only when authorized** (Render resume + Supabase project), per the
   PowerShell runbook (`STAGING-VERIFICATION-RUNBOOK.md`).
5. **Resolve synthetic-account authentication** (the "Invalid login credentials" failure) before
   re-running live customer- and document-isolation tests; do not mark isolation passed until it does.
6. **Complete remaining authenticated staging tests** (isolation, document isolation, CRUD, functional,
   restart/persistence) with synthetic data and mock AI.
7. **Review production migration readiness**; await SEPARATE owner approval for any paid upgrade,
   production migration, deployment, or InsForge retirement.

## Milestone 8 — Live staging verification (owner-confirmed at `1313d48`, 2026-12-26)
Owner reran the authenticated live staging suite (synthetic accounts, mock AI, simulated payments) and
reported the following results. These are **owner-reported** results recorded as confirmed by the owner:
- Both synthetic accounts authenticate successfully (passwords were reset by the owner; original
  synthetic user IDs preserved).
- Customer isolation: **ALL PASS**.
- Render staging deployed at `044a0a1`.
- External security checks: **200 / 401 / 401 / 401**.
- Render publishable key configuration corrected.
- Live document isolation: **ALL PASS, 14/14**.
- CRUD comparison regression (`test:crud-compare`, offline): **ALL PASS, 12/12**.
- Live CRUD: **ALL PASS — 83 ran, 0 failed** (the prior sole failure, service-history `deployments`
  nested-JSON round-trip, was corrected at `1313d48` — jsonb key-order compare defect, not data loss).

**Remaining M8 work:** functional verification (frontend + approved UI removals, ClaimBuilder workflow,
synthetic uploads + mock AI, document generation, account/profile, affiliate persistence, simulated
Stripe webhook, post-restart persistence) — plan documented in `PHASE-II-MILESTONE-8-FUNCTIONAL-VERIFICATION-PLAN.md`.
Synthetic data / mock AI / simulated payments only. No paid services, no production changes, no migrations,
no InsForge removal, no additional deployment.

## Payment-testing deferral (owner directive 2026-12-26)
Owner deferred ALL live Stripe checkout, payment processing, subscription purchases, promo-code
redemption, and payment-related functional testing. Pricing, subscription tiers, existing checkout code,
payment restrictions, and customer entitlements are NOT modified; Stripe architecture/integrations are
preserved intact for future authorized testing. Milestone 8 continues with non-payment-dependent
functionality, database persistence, security verification, and migration readiness only. Any functional
feature blocked by the payment gate (M8 Section 7 Stripe/webhook verification, and any entitlement/tier/
promo-gated behavior) is recorded **deferred/unverified — not passed**. No paid services activated, no
production change, no InsForge removal, and payment restrictions are not bypassed globally. See
`PHASE-II-MILESTONE-8-FUNCTIONAL-VERIFICATION-PLAN.md` (Payment gate + remaining non-payment order).

## 🛑 DEVELOPMENT PAUSE #2 (owner directive 2026-12-26) — checkpoint `1d33471`

**Development is PAUSED again.** No further coding, testing, deployment, migrations, paid integration
activation, database changes, production modifications, or resource deletion until the owner explicitly
authorizes resumption. The owner **approves preservation** of the remaining non-payment verification plan
but does **not** authorize beginning that testing yet. This section is documentation only.

**Current checkpoint / branch:** `1d33471` on `claude/vcn-modernization-1797979802`.

### Completed work preserved (as recorded; owner-confirmed where noted)
- Customer isolation: **ALL PASS** (owner-confirmed).
- Document isolation: **14/14 PASS** (owner-confirmed).
- Live CRUD: **83/83 PASS** (owner-confirmed; the service-history `deployments` jsonb compare fix at
  `1313d48`).
- CRUD comparison regression (`test:crud-compare`, offline): **12/12 PASS**.
- Synthetic account authentication and dashboard access (owner-confirmed).
- Latest frontend modifications (approved UI removals: MOS/AFSC field, Deployments & Locations, the
  Medical History & Conditions step, the Personal Narrative feature; workflow rewired — `d0aa3eb`).
- Deferred Stripe/payment testing plan (Section 7 deferred/unverified — not passed).

### Infrastructure & preservation
InsForge infrastructure and complete InsForge/Supabase dual-backend compatibility maintained. All source
code, intellectual property, documentation, staging data, and Render configurations preserved. No paid
services activated; no production, schema, or migration change; no resource deletion.

### Render staging status — ⚠️ SUSPENSION NOT YET CONFIRMED
Per owner instruction, Render staging is **recorded as suspended ONLY after the owner confirms its
suspension**. As of `1d33471` the owner has **not** reconfirmed suspension in this phase (staging was
updated to `044a0a1` and used for the M8 live tests), so suspension is **unconfirmed/pending** here.
Do not assert staging is suspended until the owner confirms.

### Resume requirements
Resume ONLY on explicit owner authorization. On resume: recover `1d33471` non-destructively
(`git fetch` + `git merge --ff-only`); confirm staging credential security (active key
`vcn_staging_render_v3`; do not rotate or recreate); then proceed with the approved remaining non-payment
verification order in `PHASE-II-MILESTONE-8-FUNCTIONAL-VERIFICATION-PLAN.md`. Payment testing, paid
upgrade, production migration/cutover, deployment, and InsForge retirement each require SEPARATE owner
authorization.

## Safety invariants (unchanged)
Pricing/Stripe/billing/checkout/GoHighLevel untouched and inactive; all IP preserved; no customer
or production data imported; no additional paid resources.
