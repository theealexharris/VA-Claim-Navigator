# VA Claim Navigator — Render Staging Runbook (existing Render Pro workspace)

> Uses **your existing Render Pro workspace** — no new provider. No paid resource is created and no
> production setting is changed by me; **you** perform the dashboard actions below. Production
> (VAClaimNavigator.com, `main`) stays untouched.

## 1) Architecture review (as built)
- **One web service** runs Express (`tsx server/index.ts`) which **serves the built React client**
  (`dist/public`, SPA fallback) **and** the `/api/*` routes.
- **Database = Insforge SDK** (no direct `DATABASE_URL` required). ⚠️ **The Insforge base URL defaults to a
  hardcoded PRODUCTION project** (`server/insforge.ts`) if `INSFORGE_API_BASE_URL` is not set — so staging
  **must** override it, or it will talk to production. This is the key isolation control.
- Stripe is **lazy** — the server starts fine with **no** Stripe keys; checkout simply stays inactive.
- Client routing uses normal paths (the server provides SPA fallback), so **do not** set `VITE_HASH_ROUTER`.

## 2) Separate Web Service vs Preview Environment — recommendation
**Create a separate standalone Web Service** (not a Preview Environment).
- A **Preview Environment inherits the parent (production) service's environment variables**, which would
  pull production Insforge/Stripe credentials into staging — exactly what must be prevented. There is no
  `render.yaml` to scope them with `sync:false`.
- A standalone service gives you a clean env-var set, a stable URL for testing, and full isolation.

## 3) Lowest-cost suitable configuration
- **Instance type: Free ($0)** if available in your workspace — fine for owner testing (spins down when
  idle; first request cold-starts ~30–60s).
- If you want always-on (no cold starts): **Starter ($7/mo)** — this is a paid resource, so **only you**
  choose it; I will not create it.

## 4) Create the staging Web Service (your dashboard actions)
1. Render Dashboard → **New +** → **Web Service**.
2. **Connect repository:** `theealexharris/VA-Claim-Navigator`.
3. **Name:** `vcn-staging` (anything that is not the production service).
4. **Branch:** `claude/vcn-modernization-1797979802`  ← the dev branch (NOT `main`).
5. **Region:** same as production is fine.
6. **Build Command:** `npm install && npm run build`
7. **Start Command:** `npm run start`
8. **Instance type:** Free (or Starter if you approve the $7/mo).
9. **Auto-Deploy:** your choice (On = redeploys on each push to the dev branch).
10. Add the environment variables in step 5 **before** the first deploy, then **Create Web Service**.

## 5) Environment variables (names only — set values in Render's env store, never in chat/git)
**Isolation-critical (must point to STAGING, not production):**
- `INSFORGE_API_BASE_URL` = your **staging** Insforge project URL
- `INSFORGE_ANON_KEY` = your **staging** Insforge anon key
- (`INSFORGE_API_KEY` only if you use it in place of the anon key — staging value)

**Core:**
- `NODE_ENV` = `production`  (Render builds/serves the prod bundle; staging is isolated by its own creds)
- `SESSION_SECRET` = a **new** random string (staging-only)
- `PUBLIC_APP_URL` = the staging URL Render assigns (set after first deploy, then redeploy)
- `REGULATORY_ADMIN_EMAILS` = your email (to exercise admin controls)

**Keep payments/marketing OFF in staging:**
- **Do NOT set** `STRIPE_SECRET_KEY`, `STRIPE_PUBLISHABLE_KEY`, `STRIPE_WEBHOOK_SECRET`,
  `STRIPE_PRICE_ID_PRO/DELUXE/BUSINESS` — leave unset so live payments are inactive. (If you want to test
  the checkout UI only, use Stripe **test-mode** keys — never live keys.)
- **Do NOT set** `GHL_ENABLED` / `GHL_API_KEY` / `GHL_LOCATION_ID` — GoHighLevel stays inactive.

**Optional:**
- `SMTP_HOST` / `SMTP_PORT` / `SMTP_SECURE` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` — a **test** mailbox,
  or leave unset to skip email.
- `DATABASE_URL` — **not required** (Insforge SDK is the database). Leave unset unless running Drizzle.
- `AFFILIATE_DATA_DIR` — optional; defaults are fine.

See `.env.staging.example` in the repo for the full name list (no secrets).

## 6) Isolated staging backend — updated for the Insforge hosted sunset (2027-03-31)
**Do not create another paid hosted Insforge project for staging.** Instead, use an isolated backend seeded
with **synthetic data only**, chosen to also de-risk the shutdown (see `BACKEND-MIGRATION-RECOMMENDATION.md`):
- **Preferred:** stand up a **self-hosted Insforge (Docker)** instance (Apache-2.0) and point staging at it —
  near-zero code change, and it doubles as the migration bridge.
- **Alternative:** a **Supabase free project** (synthetic data) behind the adapter seam, if you want to pilot
  the managed target.
- If you still prefer a hosted Insforge staging project, confirm its remaining service availability first and
  authorize it explicitly.

Then set staging env vars (synthetic backend only — never production):
- `INSFORGE_API_BASE_URL` → your self-hosted/synthetic instance URL
- `INSFORGE_ANON_KEY` → that instance's key
- Seed **synthetic** records only; never import or connect production data.

## 7) Preventing production bleed-through (checklist)
- [ ] `INSFORGE_API_BASE_URL` + `INSFORGE_ANON_KEY` are the **staging** project's (not production's).
- [ ] No Stripe live keys set in staging.
- [ ] No GHL vars set in staging.
- [ ] New `SESSION_SECRET` (not production's).
- [ ] Standalone service (not a Preview Environment that inherits prod env).
- [ ] Production service and `main` untouched.

## 8) First deploy & smoke test
1. Create the service → watch **Logs** for "live."
2. Set `PUBLIC_APP_URL` to the assigned URL → **Manual Deploy / redeploy**.
3. Smoke-test (synthetic account): `/`, `/education`, `/software`, `/consulting`, `/legal`, register, login,
   `/dashboard/*`, regulatory search, narrative DOCX/PDF export, session deletion.
4. Confirm `/api/regulatory/manifest` shows the verified dataset (97 sections / 835 codes, 2026-12-21).
5. Share the staging URL for owner review.

## 9) Rollback / teardown (staging only)
- Redeploy a previous build from the service's **Deploys** tab, or **Suspend**/**Delete** the staging
  service to stop it. Production is unaffected either way.

## What I need from you to produce the live staging URL
Only you can click in your Render/Insforge dashboards and set secrets. Complete steps 4–6 (create the
service on the dev branch, create the staging Insforge project, set the env vars). Once the service is up,
send me the staging URL and I'll run the full end-to-end test pass (synthetic data) from the
`E2E-TEST-PLAN-AND-RESULTS.md` checklist and report back.
