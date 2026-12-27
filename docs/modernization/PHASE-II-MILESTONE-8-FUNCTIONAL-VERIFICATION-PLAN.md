# Milestone 8 — Functional Verification Plan (staging, synthetic only)

**Branch:** `claude/vcn-modernization-1797979802` · **Checkpoint:** `1313d48`
**Constraints:** synthetic data, **mock AI** (`AI_PROVIDER=mock`), **simulated payments** only. No paid
services, no production changes, no migrations, no InsForge removal, no additional deployment. All steps
are **owner-run** against the existing staging deployment; Claude does not execute live tests.

**Preconditions (already confirmed at `1313d48`):** both synthetic accounts authenticate; customer
isolation ALL PASS; document isolation 14/14; live CRUD 83/83; security 200/401/401/401; Render staging
at `044a0a1`; publishable key corrected. Set `AI_PROVIDER=mock` for all AI steps so no paid provider is
touched (unset under Supabase fails closed by design).

## 1. Frontend + approved UI removals (regression)
Sign in as a synthetic user and confirm the approved removals stay removed and the workflow is intact:
- **Service History**: no "Primary MOS / Rating / AFSC" field; no "Deployments & Locations" section;
  saving advances to **Claim Builder** (not Medical Conditions).
- **Sidebar**: no "Medical Conditions" step and no "Personal Narrative" item; steps read
  1 Personal Info → 2 Service History → **3 Claim Builder**.
- **Routes**: `/dashboard/medical-history` and `/dashboard/narrative` resolve to not-found/redirect
  (pages were deleted); no dead "Narrative Builder" links on the Software info page.
- Expected: underlying backend data contract unchanged (service-history still accepts/returns
  `mos`/`deployments`, now default/empty from the UI).

## 2. ClaimBuilder workflow gating
- With an incomplete profile → Claim Builder locked, redirect to Personal Info.
- Profile complete, Service History incomplete → Claim Builder locked, redirect to Service History,
  message "Complete Service History first".
- Profile + Service History complete → Claim Builder **unlocks** (no longer gated on Medical Conditions).

## 3. Synthetic uploads + mock AI analysis
- `POST /api/uploads/request-url` returns a scoped upload URL for the authenticated synthetic user only;
  upload a synthetic (non-PII) test file; confirm it lands under that user's storage prefix and is not
  visible to the second synthetic user (re-confirms document isolation).
- `POST /api/ai/analyze-medical-records` with `AI_PROVIDER=mock` returns a deterministic mock analysis;
  confirm no outbound call to a paid provider (fail-closed if misconfigured).

## 4. Document generation
- `POST /api/ai/generate-lay-statement`, `/generate-buddy-statement`, `/generate-claim-memorandum`
  (mock provider): confirm each returns a generated draft for synthetic input and persists via the
  active backend; verify `GET /api/documents` lists only the owner's documents and `/api/documents/:id`
  enforces ownership.

## 5. Account / profile functionality
- Read/update synthetic profile; confirm camelCase contract and that `userId`/identity is preserved
  across update; confirm cross-user profile access is denied (403/404).

## 6. Affiliate persistence
- `POST /api/affiliates/register` (synthetic affiliate), `/login`; create a `POST /api/referrals`,
  read `GET /api/referrals` and `/api/referrals/stats`; confirm records persist through the active
  (Supabase) affiliate backend with no silent fallback, and codes/hashes are stable.

## 7. Simulated Stripe webhook verification
- Replay **simulated** Stripe events only (no live keys): confirm claim→commit→release ledger is
  idempotent on duplicate event ids, interrupted events recover via lease, subscription ownership is
  checked against the stored Stripe customer id, and no duplicate entitlement is granted. (Offline
  `test:stripe` / `test:ledger` already PASS; this step confirms against staging persistence.)

## 8. Persistence after an authorized Render restart
- **Owner-authorized** restart of the existing staging service only (no redeploy, no new resource):
  after restart, re-read records created in steps 3–6 and confirm they persist (durable Supabase
  storage), auth/session still works, and no data was lost.

## Exit criteria
All eight areas PASS on synthetic data with mock AI and simulated payments. Milestone 8 is **not**
complete until the owner confirms these functional results. No production, paid, migration, InsForge, or
deployment action is part of this plan.
