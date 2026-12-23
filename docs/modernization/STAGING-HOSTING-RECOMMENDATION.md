# VA Claim Navigator — Staging Hosting Recommendation

> **Decision document — awaiting owner approval before any paid resource is created or any charge
> is incurred.** No hosting has been provisioned. `main` and production remain untouched.

## Recommended platform: **Render** (same as production)
The production app already runs on Render (Node/Express + Vite build). Using a **separate Render service**
for staging gives the closest parity to production with the least configuration drift, and keeps staging
fully isolated from the production service, branch, and database.

| | Option A — **Render Free** (recommended to start) | Option B — Render Starter |
|---|---|---|
| Cost | **$0/mo** | **$7/mo** |
| Always-on | No — spins down after ~15 min idle; first hit cold-starts (~30–60s) | Yes |
| Good for | Owner testing sessions | Demos / shared review without cold starts |

**Recommendation:** start on **Free ($0)**; upgrade to Starter only if cold-starts hinder your testing.

### Alternatives (if you prefer)
- **Railway** (~$5/mo usage-based) — easy, good DX.
- **Fly.io** (free allowance, then usage) — more control, more setup.
Render is recommended for architecture match.

## Configuration requirements
- **New Render Web Service** from GitHub repo `theealexharris/VA-Claim-Navigator`, branch
  **`claude/vcn-modernization-1797979802`** (the dev branch; **not** `main`).
- Build command: `npm install && npm run build` · Start command: `npm run start` (production server
  serving the built client + API). (Confirm against `package.json` scripts at setup.)
- Health check path: `/` or `/api/auth/status`.
- Auto-deploy: optional (can deploy the branch on push).

## Required environment variable NAMES (values set in Render's secret store — never in chat or git)
- `NODE_ENV=staging`
- `SESSION_SECRET` — new random value, staging-only
- `PUBLIC_APP_URL` — the staging URL Render assigns
- `INSFORGE_API_BASE_URL` / `INSFORGE_ANON_KEY` (and any `INSFORGE_PROJECT_*`) — **staging** Insforge project
- `DATABASE_URL` — **staging** database only (if the server connects directly)
- `REGULATORY_ADMIN_EMAILS` — your email, to exercise admin controls
- `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` — optional; a test mailbox (or leave email disabled)
- `STRIPE_*` — **omit or use Stripe TEST keys only**; do **not** put live keys in staging (checkout stays
  inactive for testing)
- `GHL_*` — leave **unset** (GoHighLevel stays inactive)
- `VITE_HASH_ROUTER` — leave **unset** (full server has SPA fallback; path routing is correct)

*(Exact names will be reconciled against the repo's config at provisioning; this is the planned set.)*

## Insforge staging configuration (see INSFORGE-STAGING-SETUP.md)
A **separate Insforge project/environment** seeded with **synthetic data only** — never the production
project or production database. The staging service points only at staging Insforge credentials.

## Deployment instructions (once approved + credentials set)
1. Create the Render service on the dev branch (settings above).
2. Add the staging env vars in Render's dashboard secret store.
3. Trigger the first deploy; watch logs for "live."
4. Smoke-test: `/`, `/education`, `/software`, `/consulting`, `/legal`, register/login, `/dashboard/*`,
   regulatory search, narrative export, session deletion.
5. Share the staging URL + test-account instructions.

## Rollback procedures
- **Staging is isolated:** rolling it back never affects production.
- Redeploy a previous build from Render's Deploys tab, or **suspend/delete** the staging service to stop it.
- Production rollback (unchanged from plan): production stays on `main` @ `c3c530c`; see
  `DEPLOYMENT-AND-ROLLBACK-PLAN.md`.

## Charges / approval gate
Render Free is **$0**. Any upgrade (Starter $7/mo), a paid Insforge tier for a second project, or any other
paid resource **requires your explicit approval first** — I will not create paid resources without it.
