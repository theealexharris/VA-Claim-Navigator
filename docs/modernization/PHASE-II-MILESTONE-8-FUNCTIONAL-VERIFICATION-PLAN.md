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

## 7. Stripe / payment verification — ⏸️ DEFERRED (owner directive 2026-12-26)
**Status: DEFERRED / UNVERIFIED — not passed.** Per owner directive, all live Stripe checkout, payment
processing, subscription purchases, promo-code redemption, and payment-related functional testing are
deferred. Do not run live or simulated payment/webhook functional tests against staging, and do not
modify pricing, tiers, checkout code, payment restrictions, or customer entitlements. Stripe architecture
and integrations are preserved intact for future authorized testing.
- Already-complete, non-live evidence (unchanged): offline `test:stripe` and `test:ledger` PASS at the
  code level (ledger idempotency, lease recovery, ownership check, no duplicate entitlement). These are
  existing code-level results, **not** a staging payment test, and do not satisfy this deferred item.
- Any functional feature that depends on a completed payment, an active subscription tier, or promo-code
  redemption is recorded as **deferred/unverified**, not passed, until the owner authorizes payment
  testing.

## 8. Persistence after an authorized Render restart
- **Owner-authorized** restart of the existing staging service only (no redeploy, no new resource):
  after restart, re-read records created in steps 3–6 and confirm they persist (durable Supabase
  storage), auth/session still works, and no data was lost.

## Payment gate (owner directive 2026-12-26)
Payment testing is deferred. Steps 1–6 and 8 (all non-payment-dependent) proceed on synthetic data and
mock AI. Step 7 and any entitlement/tier/promo-gated behavior are **deferred/unverified**. Where a
non-payment step reaches a point that requires a completed payment or active paid tier, that sub-check is
recorded as deferred, not passed; the rest of the step still runs. No payment restriction is bypassed
globally and no checkout/pricing/entitlement code is modified.

## Remaining non-payment staging verification order (for owner approval)
1. Section 1 — frontend + approved UI removals regression.
2. Section 2 — ClaimBuilder workflow gating.
3. Section 5 — account/profile functionality.
4. Section 3 — synthetic uploads + mock AI analysis.
5. Section 4 — document generation (mock AI).
6. Section 6 — affiliate persistence (record-level; reward-payout/entitlement parts deferred).
7. Section 8 — persistence after an authorized Render restart.
8. Migration-readiness review (read-only; no migration executed).
(Section 7 Stripe/payment verification deferred until separately authorized.)

## Exit criteria
Sections 1–6 and 8 PASS on synthetic data with mock AI. Payment-dependent checks (Section 7 and any
entitlement/tier/promo-gated behavior) are recorded **deferred/unverified**. Milestone 8 is **not**
marked complete until the owner confirms the non-payment functional results and separately authorizes and
completes payment testing. No production, paid, migration, InsForge, or deployment action is part of this
plan.
