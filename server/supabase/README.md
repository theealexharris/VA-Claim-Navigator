# Supabase backend adapter (`server/supabase/`)

**Additive & provider-gated.** Nothing here activates unless `BACKEND_PROVIDER="supabase"`. The existing
Insforge path stays the default, so current functionality and IP are preserved while the Supabase backend is
prepared and tested on **staging** with **synthetic data only**.

## Modules
| File | Purpose |
|---|---|
| `env.ts` | Provider gate + config (names only; values from the secret store). Documents that the **server auth workflow does NOT need the publishable key**. |
| `client.ts` | `adminClient()` (secret key — admin/service only, bypasses RLS) and `userClient(jwt)` (least-privilege, RLS-enforced). |
| `auth.ts` | Local JWT verification via **JWKS** (`jose`): signature, issuer, audience, expiration, identity. `requireSupabaseAuth()` / `optionalSupabaseAuth()` mirror the Insforge middleware contract (`req.user`, `req.authSession`). |
| `db.ts` | Drizzle (`shared/schema.ts`) over `pg` using the **transaction pooler** (`DATABASE_URL`). Lazy; never connects on import. |
| `storage.ts` | `uploads` bucket adapter: per-user prefixes, delete-on-session-end, and a 2-hour fallback sweep for orphans. |
| `guards.ts` | **Fail-closed** `assertStagingTarget()` — refuses any production target. |
| `migrate.ts` | Staging migration runner (direct/session connection), guarded. |
| `seed-synthetic.ts` | Synthetic-only seeding (auth users + app rows), guarded. |
| `testGuards.ts` | Tests the fail-closed logic (8/8 pass). |

## Connection choice
- **Runtime:** transaction pooler (port 6543) → `DATABASE_URL`. node-postgres issues unnamed queries,
  compatible with the pooler.
- **Migrations:** direct/session connection (5432) via `npm run staging:migrate` — never the runtime pool.

## Does the server auth workflow need the publishable key?
**No.** The server verifies JWTs with the public **JWKS** and performs privileged ops with the **secret key**.
The publishable key is only for a browser calling Supabase directly (RLS-safe), which this app does not do.

## Running (only after the owner confirms staging is configured)
```
npm run db:generate        # (already generated: migrations/0000_supabase_baseline.sql)
# Fail-closed — requires explicit staging opt-in and a non-production DATABASE_URL:
MIGRATION_ENV=staging ALLOW_STAGING_MIGRATION=true DATABASE_URL="<staging DIRECT 5432>" npm run staging:migrate
psql "<staging DIRECT 5432>" -f migrations/supabase/rls-policies.sql
MIGRATION_ENV=staging ALLOW_STAGING_MIGRATION=true DATABASE_URL="<staging>" SUPABASE_URL=... SUPABASE_SECRET_KEY=... npm run staging:seed
```

## Not done here (by instruction)
- No migration/seed is run against any database (awaiting owner confirmation).
- No production data or production auth accounts are imported.
- Routes are not yet switched to the Supabase middleware (flip is a one-line swap per route once staging is
  validated); the Insforge path remains active until cutover.
