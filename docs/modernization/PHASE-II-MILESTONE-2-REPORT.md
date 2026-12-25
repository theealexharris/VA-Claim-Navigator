# VA Claim Navigator — Phase II · Milestone 2 Report (Supabase Functional Completion)

**Branch:** `claude/vcn-modernization-1797979802` · **Started from:** `7f31130` · **Scope:** Supabase
adapter functional completion + field-mapping correctness + security audit + regression tests.
**No** production change, merge, DB reset/migrate/reseed, Render resume, paid resource, AI activation,
or Stripe/GHL/email/analytics change. Synthetic data only. Hold for approval before Milestone 3.

## 1. Summary of completed work
- **Found and fixed a systemic field-mapping defect** in `SupabaseStorageService` that would break
  create/update of veteran-data records in Supabase mode and return wrong-cased fields to the client.
- Added a **bidirectional mapping** (write: camelCase→snake_case; read: snake_case→camelCase) applied
  consistently to the eight veteran-data CRUD tables; left `users`, `referrals`, Stripe, supplemental,
  and `site_stats` on their existing bespoke mappers (correct and intentional).
- Audited auth/registration/session/profile/storage/ownership and the nine listed service areas.
- Added two offline regression suites (helper-level and adapter-end-to-end) and extended coverage.
- Full offline gate green; client build green.

## 2. Identified defects and corrections
| # | Defect | Severity | Correction |
|---|--------|----------|------------|
| D1 | `create*`/`update*` for `service_history`, `medical_conditions`, `claims`, `lay_statements`, `buddy_statements`, `documents`, `appeals`, `consultations` inserted/updated **camelCase** keys (from `insert<X>Schema`, drizzle-zod) into **snake_case** PostgREST columns → writes fail in Supabase mode | **High (functional)** | Wrapped every in-scope insert/update payload with `keysToSnake()` |
| D2 | `get*` **list**, **byClaim**, and **create/update return** values for those tables returned raw snake_case → client (camelCase, built for Insforge) saw `undefined` fields | **High (functional)** | Return `rowToCamel`/`rowsToCamel` from all in-scope read and write methods (previously only a few `getById` were mapped) |
| D3 | Mapping was inconsistent/partial from the earlier owner-delete hotfix (only 6 getters) | Medium | Made mapping uniform across the eight tables; documented the exclusions |

Correctness guards: `keysToSnake` drops `undefined` (so partial updates don't null columns), leaves
already-snake keys unchanged, and preserves values (e.g. `symptoms` jsonb arrays). `updated_at` is
still stamped on updates.

## 3. Files modified
- `server/supabase/storage-service.ts` — added `keysToSnake()` (exported); applied bidirectional
  mapping to the eight veteran-data tables' read/write methods. Users/referrals/Stripe/supplemental/
  site_stats untouched.
- `server/supabase/testStorageMapping.ts` — extended: `keysToSnake` cases + camel↔snake round-trip
  (4 → 8 checks).
- `server/supabase/testAdapterMapping.ts` — **new**: stubs the PostgREST builder to prove the adapter
  applies the mapping end-to-end (captured insert/update payloads are snake_case; returns are camelCase).
- `package.json` — added `test:adapter`.
- `docs/modernization/STAGING-SHUTDOWN-CHECKPOINT.md` — progress recorded.

## 4. Test results (executed this session — offline)
```
tsc --noEmit ............................. 0 errors
test:guards ............................. ALL PASS
test:rls (schema) ....................... ALL PASS
test:atomic ............................. ALL PASS (4)
test:providers .......................... ALL PASS (11)
test:perms .............................. ALL PASS
test:analytics .......................... ALL PASS
test:mapping ............................ ALL PASS (8)   [helper + round-trip]
test:adapter ............................ ALL PASS (4)   [end-to-end create/update/list]
verifyDataset (regulatory) .............. ALL PASS
testPhase2 (document engine) ............ ALL PASS
client build (vite) ..................... OK
```
> Live suites (`test:isolation`, `test:docs`) require real staging credentials and a running service;
> per directive the service was **not** resumed. They remain an owner-run step (Section 8).

## 5. Security findings
- **No service-role leak into customer data routes.** All customer CRUD routes pass
  `session.accessToken` → user-scoped client → RLS enforced. The four token-less `storage.*` calls are
  legitimate: self-service user-row resolution in `ensureUserRow` (caller's own identity), the public
  referral-code endpoint (returns only `{valid:true}`, never user IDs), public stat counters, and the
  Stripe-path privileged `stripe_customer_id` write (server-controlled; a user may never set it).
- **No over-exposure of sensitive fields.** `dbUserToApiUser` omits `password`, `stripe_customer_id`,
  and `stripe_subscription_id`; SSN/VA file number are returned only to the authenticated owner. The
  user table was deliberately **not** remapped so this stripping (which reads snake_case) is preserved.
- **Privilege protections preserved.** Referral insert/update privileged-column strips and the user
  privileged-column strip are untouched; `keysToSnake` is not applied to those paths.
- No new secrets, logs, or connection strings introduced; none in the repo.

## 6. Remaining dependencies (outside Milestone 2 scope)
- **AI engine (`server/ai-service.ts`) is still Insforge-bound** — the only functional blocker to full
  Supabase independence. Scheduled for **Milestone 3** (approved: Anthropic primary, OpenAI secondary,
  mock provider; no paid activation without approval).
- Intentionally retained for production compatibility: Insforge production auth/data/storage path,
  `isInsforgeAnonKeyConfigured()` gating, `insforgeStorage.serveFile` (Insforge `/objects`), CSP host,
  Stripe, GoHighLevel (inactive).
- Nine residual dependency vulnerabilities — deferred to **Milestone 6** (needs compatibility review;
  no `npm audit fix --force`).

## 7. Outstanding steps before Milestone 3
1. Owner-run live re-verification of create/update/list for the nine service areas against staging
   (confirms D1/D2 fixes end-to-end on the real database). Commands in Section 8.
2. Milestone 3 go-ahead (AI architecture) — held per your instruction.

## 8. Owner verification (PowerShell)
Run from the local staging checkout. These are **read/validate only**; no migrate/seed/deploy.
```powershell
Set-Location "C:\Users\Alex Harris\VA-Claim-Navigator-staging-local"
git fetch origin claude/vcn-modernization-1797979802
git checkout claude/vcn-modernization-1797979802
git pull --ff-only origin claude/vcn-modernization-1797979802
npm install

# Offline gate (no DB, no network to Supabase):
npm run test:providers
npm run test:mapping
npm run test:adapter
npx tsc --noEmit

# Live, authenticated end-to-end (requires the rotated staging credentials in your env/.env.staging;
# uses the SYNTHETIC accounts only — no real veteran data):
npm run test:isolation
npm run test:docs    # expect 14 checks
```
If a live query returns `permission denied`, run `npm run staging:repair-perms` (idempotent) once, then
re-run. Do **not** migrate, reseed, or resume Render.

---
*Milestone 2 deliverable. Awaiting authorization before Milestone 3. No infrastructure, database, or
production changes were made.*
