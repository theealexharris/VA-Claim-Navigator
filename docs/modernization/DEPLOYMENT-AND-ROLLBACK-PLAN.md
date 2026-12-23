# VA Claim Navigator — Deployment & Rollback Plan

> **No deployment will occur without the owner's express written authorization.** This plan
> documents how to deploy and roll back when authorized. `main` is the production branch
> (Render auto-deploys `main`). All modernization work is on `claude/vcn-modernization-<ts>`.

## Pre-deployment checklist (owner-gated)
- [ ] Owner authorizes deployment in writing.
- [ ] Confirm **no pricing/Stripe/billing** changes are included (they are excluded by instruction).
- [ ] Confirm individualized-claims production restrictions remain in place.
- [ ] Set required environment variables in Render (see below).
- [ ] Verify the regulatory dataset file is present and `status: "ingested"` (97 sections / 835 codes, effective 2026-12-21).
- [ ] Green: `tsc`, regulatory tests (`testRegulatory`, `testImport`, `testPdf`), document tests (`testPhase2`).
- [ ] `vite build` succeeds.

## Required / relevant environment variables
Existing: `SESSION_SECRET`, `DATABASE_URL`, `INSFORGE_ANON_KEY`, `STRIPE_*` (unchanged),
`SMTP_*` (booking email), `PUBLIC_APP_URL`.
New (optional, safe defaults):
- `REGULATORY_ADMIN_EMAILS` — comma-separated admin allowlist for regulatory import/update routes.
- `GHL_ENABLED` (default unset/false), `GHL_API_KEY`, `GHL_LOCATION_ID` — GoHighLevel stays **disabled** until approved.

## Deployment steps (when authorized)
1. Open a PR from `claude/vcn-modernization-<ts>` → `main`; review the diff.
2. Merge the PR. Render auto-deploys `main`.
3. Watch Render **Events/Logs** for "Your service is live."
4. Smoke-test: homepage, `/education`, `/software`, `/consulting`, `/legal`,
   `/dashboard/regulatory` (search `5003`, `tinnitus`), `/dashboard/narrative` (export DOCX/PDF),
   booking email, auth/login. Confirm `/api/regulatory/manifest` shows the verified dataset.
5. Hard-refresh (Ctrl+Shift+R) to clear cached assets.

## Rollback
- **Rollback point:** `main` @ `c3c530c` (pre-modernization) — also tagged
  `rollback/pre-modernization-<ts>` on the dev checkout.
- **Fast rollback:** in Render, redeploy the previous successful deploy (the `c3c530c` build).
- **Git rollback:** `git revert` the merge commit on `main`, or reset `main` to `c3c530c`
  (force-push only with owner authorization), then let Render redeploy.
- The regulatory dataset JSON is committed on the branch; a rollback to `c3c530c` removes the
  modernization (including the dataset). If only a partial rollback is needed, revert specific
  commits rather than the whole branch.

## Post-deployment
- Monitor logs for errors (rate-limit/`trust proxy` already configured).
- Run the accessibility follow-ups (see ACCESSIBILITY-ASSESSMENT.md) before public launch.
- Keep GoHighLevel disabled until a separate, approved activation step.
