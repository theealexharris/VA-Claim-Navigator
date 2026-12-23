# VA Claim Navigator — Supabase Staging Connection Configuration (for owner review)

**Status:** configuration guidance only — **nothing is connected yet**. No secrets appear here, in code, logs,
or git. Staging uses **synthetic data only**. Production, pricing, Stripe, billing, checkout, and GoHighLevel
are untouched.

## Architecture fit (why almost everything is server-side)
- The React frontend **only calls the Express `/api`** and stores its session token in the browser; it does
  **not** talk to any backend SDK directly.
- The Express server currently verifies tokens by calling Insforge's REST API. With Supabase, the server will
  verify Supabase-issued JWTs **locally via JWKS**, and use the Supabase **secret key** for privileged
  database/storage/auth-admin operations.
- **Conclusion:** Supabase credentials live **on the Render backend only**. The frontend needs **no** Supabase
  variables in the current architecture.

## 1. Supabase packages / SDKs needed (server-side)
- **`@supabase/supabase-js`** — Auth Admin, Storage, and data access with the **secret key**.
- **`jose`** — verify Supabase JWTs against `SUPABASE_JWKS_URL` (asymmetric RS256/ES256) in the auth
  middleware (replaces the remote Insforge token check).
- **`pg`** + **`drizzle-orm`** — already in the project; used for direct Postgres / migrations against the
  existing `shared/schema.ts` (no schema redesign).
- (No `postgres.js` needed — `pg` works with the pooler.)

## 2. Environment variables to configure (names only; set values in Render's secret store)
**Backend (Render) — required:**
- `SUPABASE_URL` — your staging project URL
- `SUPABASE_SECRET_KEY` — `sb_secret_…` (server-only; replaces the legacy `service_role`; **bypasses RLS**)
- `SUPABASE_JWKS_URL` — for local JWT verification
- `DATABASE_URL` — the **connection pooler** string (see §3), includes the DB password

**Backend — optional / situational:**
- `SUPABASE_PUBLISHABLE_KEY` — `sb_publishable_…` (replaces the legacy `anon` key; **RLS-safe**). Only needed
  if/when the server hands a client token to the browser for direct Supabase calls. **Not required now.**

**Keep OFF staging (unchanged):** all `STRIPE_*`, all `GHL_*`. Keep existing `INSFORGE_*` only while running
the Insforge adapter in parallel; remove once cut over.

## 3. Direct PostgreSQL vs. connection pooler
Use the **connection pooler (Supavisor)** — not the raw direct connection — for the running app:
- **App runtime:** **Transaction pooler (port 6543)** → set as `DATABASE_URL`. With the transaction pooler,
  **disable prepared statements** in the client (pg/Drizzle) to avoid pooling conflicts.
- **Migrations only** (`drizzle-kit push`): use the **direct/session connection (port 5432)**, run manually
  from a secured environment — not as the app's runtime `DATABASE_URL`.
- Rationale: pooled connections prevent exhausting Postgres connections under a persistent Render service and
  are Supabase's recommended default.

## 4. Variables that belong EXCLUSIVELY on the Render backend (never frontend)
- `SUPABASE_SECRET_KEY` — **critical**; bypasses RLS; never ship to the browser, logs, or git.
- `DATABASE_URL` — contains the DB password; backend only.
- `SUPABASE_URL` and `SUPABASE_JWKS_URL` — used server-side (not secret, but keep with the backend set).

## 5. Variables that may be exposed to the frontend
- **None are required today.** If, later, the frontend calls Supabase directly, expose **only**
  `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (publishable is RLS-safe). **Never** expose
  `SUPABASE_SECRET_KEY` or `DATABASE_URL`. (Vite inlines `VITE_*` into the client bundle — only publishable,
  RLS-safe values belong there.)

## 6. Exact Render configuration steps (your dashboard)
1. Render Dashboard → the **staging** Web Service (`vcn-staging`) → **Environment**.
2. **Add Environment Variable** for each backend name in §2: `SUPABASE_URL`, `SUPABASE_SECRET_KEY`,
   `SUPABASE_JWKS_URL`, `DATABASE_URL` (pooler string). Paste values **only** into Render's fields.
3. (Optional) add `SUPABASE_PUBLISHABLE_KEY` if you want it available for later.
4. Leave `STRIPE_*` and `GHL_*` unset. Keep `SESSION_SECRET`, `PUBLIC_APP_URL`, `REGULATORY_ADMIN_EMAILS`.
5. **Save** → Render redeploys. Use Render's secret storage (values are encrypted at rest and not printed in
   build logs). Do not place any of these in `.env` committed to git.
6. Confirm nothing sensitive is logged: the app must not `console.log` keys or `DATABASE_URL`.

## 7. Additional configuration required before connecting
**Auth**
- Create users in **Supabase Auth** (migrate from the export; if password hashes are incompatible, use a
  secure password-reset-at-cutover flow). Configure email templates/SMTP as needed.
- Server: add a **JWKS verifier** (`jose`) in `requireInsforgeAuth()`'s replacement to validate Supabase
  access tokens; keep the `isAdmin()` allowlist and deny-by-default behavior.

**Database**
- Apply the existing schema to Supabase Postgres (`drizzle-kit push` via the direct 5432 connection).
- Add **Row-Level Security (RLS)** policies so each user can access only their own rows (a security upgrade
  over app-only checks). The secret key bypasses RLS for server admin tasks; user-scoped access should run
  under the user's JWT.

**Storage**
- Create an **`uploads`** bucket (private) with policies; update the storage adapter to use
  `supabase.storage.from('uploads')`. Preserve the 2-hour temp-file cleanup behavior.

**Security/privacy**
- Secret key server-only; JWKS verification for tokens; RLS for data isolation; encrypted backups; synthetic
  data only in staging. No sensitive data to public repos or unsecured environments.

## What stays unchanged (preserved IP & restrictions)
Regulatory dataset (file-based), document export (DOCX/PDF), narrative builder, Master Evidence Index,
templates, compliance docs, and the restricted individualized-claims functionality (still production-
restricted) are unaffected by the backend swap — they sit above the adapter seam.

## Next step (awaiting your go-ahead)
On approval I will implement the **Supabase adapter** behind the existing seams (`insforge-auth.ts`,
`insforge-storage*.ts`, `ai-service.ts`) — reading only the variable **names** above, never values — add the
`@supabase/supabase-js` + `jose` dependencies, and run the migration against the **staging** project with
synthetic data. I will not connect or migrate anything until you confirm.
