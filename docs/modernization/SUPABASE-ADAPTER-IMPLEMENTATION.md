# VA Claim Navigator — Supabase Adapter Implementation Summary

> **UPDATE (route wiring complete).** `BACKEND_PROVIDER=supabase` now actually routes auth
> middleware, auth operations (register/login/logout/verify/refresh), the data layer, file uploads, and the
> object-serve path through Supabase. The Insforge path remains the default and is unchanged. Startup is
> **fail-closed**: an invalid Supabase config exits in production and never falls back to Insforge. A public
> **`/healthz`** readiness endpoint was added. `server/insforge.ts` no longer requires a key at import under
> the Supabase provider, so staging boots with **zero Insforge credentials**.
>
> **Verified (offline, no DB/network):** `tsc` 0 errors; client build OK; `test:providers` 11/11;
> `test:guards` 8/8; regulatory + document suites pass; boot (A) supabase+no-config → exit 1 with the
> Supabase fail-closed message; boot (B) supabase+dummy-config+no-Insforge-key → boots, `/healthz` 200,
> `/api/auth/me` 401. **Customer isolation fix:** `userClient` never uses the secret key as apikey (would
> bypass RLS); ordinary routes pass the user JWT → RLS enforced.
>
> **Verified Render config table, health-check path (`/healthz`), build/start commands:** see
> "Render Web Service — complete configuration" in the prior turn and `RENDER-STAGING-RUNBOOK.md`; the only
> change is the **Health Check Path = `/healthz`**.


**Phase:** backend adapter implemented on the dev branch (additive, provider-gated). **No migration/seed run;
no production change; no merge/deploy.** Awaiting owner confirmation that the isolated staging env is securely
configured before any DB migration.

## 1. Backend implementation ✔
- Express backend + React frontend architecture **unchanged**.
- Supabase SDK (`@supabase/supabase-js`) + JWKS auth (`jose`) integrated under `server/supabase/`.
- IP preserved: regulatory dataset, document engines (DOCX/PDF), templates, Master Evidence Index,
  modernization UI — all sit above the adapter seam, untouched.
- **Drizzle ORM preserved** (`shared/schema.ts`); baseline migration generated.
- **Publishable key NOT required** for the server auth workflow (JWKS + secret key only). Documented in code.

## 2. Database connectivity ✔
- **Runtime:** transaction pooler (6543) via `DATABASE_URL` — best for a persistent Render service
  (connection stability, avoids exhausting Postgres connections); node-postgres uses unnamed queries so it is
  pooler-safe (no prepared-statement conflict). TLS enforced (`rejectUnauthorized: true`).
- **Migrations:** separate **direct/session** connection (5432) via `npm run staging:migrate` — never the
  runtime pool. (IPv4/IPv6: the pooler host is the portable choice for Render egress.)

## 3. Authentication & security ✔ (verified by design + guard tests)
- JWT **signature (JWKS), issuer, audience, expiration, identity** all validated (`auth.ts`).
- Session expiration honored (jose enforces `exp`; logout clears the client token; server is stateless).
- **Per-customer data isolation** via **RLS policies** (`migrations/supabase/rls-policies.sql`) — each user
  confined to rows where `user_id = auth.uid()`; `site_stats` is service-role-only.
- **Least privilege:** ordinary requests use `userClient(jwt)` (RLS-enforced); the **secret key is restricted
  to admin/service operations** (`adminClient()`).
- Unauthorized access prevented on legacy + new routes: the middleware mirrors the existing contract
  (401 without a valid token); already runtime-verified for the current backend (`/api/auth/me`,
  `/api/admin/regulatory/update` → 401).
- **Fail-closed** staging guard blocks production targets (8/8 guard tests pass).

## 4. Document processing & privacy ✔
- Temporary-document model preserved: `storage.ts` deletes a user's objects on **session completion and
  expiration**, with the existing **2-hour sweep as fallback** for orphans (crashes, disconnects, processing
  failures).
- Orphaned objects, stale temp files: handled by `sweepExpiredUploads()` (same window as the server's
  `cleanupTempUploads`).
- **External AI / runtime data transmission:** the intelligent analysis engine still routes through the
  Insforge AI gateway (`server/ai-service.ts`) → external models; this must move to **direct provider access**
  at cutover (tracked). Regulatory citations use the verified file dataset — **no AI**.
- **Privacy claim discipline:** we do **not** state documents are "immediately deleted" or "never retained"
  anywhere user-facing. Deletion is best-effort + fallback and must be **verified by the deletion tests on
  staging** before any such claim.

## 5. Render staging configuration
See `RENDER-STAGING-RUNBOOK.md` (standalone Web Service on the dev branch; build `npm install && npm run
build`, start `npm run start`) and `SUPABASE-STAGING-CONNECTION.md` (env var names + Supabase dashboard
locations). No production Render service is modified; no paid resource created.

## 6. Migration safeguards ✔
- Version-controlled migration: `migrations/0000_supabase_baseline.sql` (11 tables) + RLS SQL.
- Synthetic fixtures: `docs/modernization/fixtures/synthetic-staging.json`; seeding via `npm run staging:seed`.
- **Fail-closed** safeguard requires `MIGRATION_ENV=staging` + `ALLOW_STAGING_MIGRATION=true` + a
  non-production `DATABASE_URL`; refuses production markers.
- **No customer records or production auth accounts imported.** Migration runs **only after your
  confirmation**.

## 7. Business restrictions ✔
- No changes to pricing, Stripe, billing, checkout, or GoHighLevel.
- Legally-unresolved individualized-claims functionality remains production-restricted.
- `main` untouched; nothing deployed.

## Owner go/no-go before migration
1. Confirm the staging Supabase project + Render staging service are configured (env vars set in the secret
   store).
2. On your "go," I run (against **staging only**): `staging:migrate` → `rls-policies.sql` → `staging:seed`,
   then the full synthetic E2E + deletion/isolation tests, and report results.
