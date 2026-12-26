# Phase II — Milestone 6 Report
## Security Hardening, Performance, Dependency Remediation & Persistent Data Preservation

**Project:** VA Claim Navigator
**Owner:** Alexander M. Harris (Pinnacle AI Consulting)
**Date:** 2026-12-26
**Branch:** `claude/vcn-modernization-1797979802`
**Continued from:** Milestone 5 (commit `047a142`)

> Restrictions honored: no production changes, no merge to `main`, no Render resumption/deploy, no DB
> changes/migration execution, no reset/reseed, no real AI calls, no live Stripe transactions, no
> GHL/email activation, no customer-data deletion, no InsForge resource deletion, no pricing/entitlement
> changes. All validation OFFLINE with synthetic fixtures + mocked transports. **No HIPAA/production
> security readiness is claimed from automated tests.**

---

## Part 1 — Stripe Payment & Entitlement Security

| # | Issue | Resolution |
|---|-------|-----------|
| 1 | In-memory/per-process idempotency | Durable ledger abstraction (`server/stripe/webhookLedger.ts`): in-memory default + prepared `SupabaseWebhookLedger` (atomic INSERT claim, multi-instance, survives restarts). Migration `0002`. |
| 2 | Marked processed before side effects | **claim → side effects → markDone**; failures `release()` the claim and raise `RetryableWebhookError` → route returns **5xx** so Stripe redelivers. Commit only after success. |
| 3 | Concurrency / duplicate events | Claim is the single choke point; durable claim is a unique-key INSERT. Duplicate/in-flight events are skipped; verified no double grant / double affiliate credit. |
| 4 | Sub-update downgraded Deluxe/Business→Pro | Tier now derived from the **actual subscribed price** (`subscription.items[0].price.id` → env map); canceled/inactive → starter. |
| 5 | Grant without payment validation | `checkout.session.completed` now requires `payment_status` paid / `status` complete before granting. |
| 6 | Add-on from client metadata | Add-on eligibility + tier derived from the **server-configured** priceId (`STRIPE_PRICE_ID_SUPPLEMENTAL`), not client input. |
| 7 | Failed/cancel/renew/recovery rules | `invoice.payment_failed` recognized & recorded without changing entitlement (Stripe dunning drives state); business rules preserved. |
| 8 | Atomic supplemental quota | Supabase consume already uses optimistic locking (conditional update on `used`); documented. Grants are idempotent via the ledger. |
| 9 | Customer→user ownership | Subscription events act only on `customer.metadata.userId` (our server-set association). Checkout `userId` is server-set under auth. |

**Tests:** `test:stripe` (10) — payment-completion gate, idempotent commit, retry-on-failure, tier
coercion, addon, affiliate single-credit, failed-payment. Synthetic events only; no network/live keys.

---

## Part 2 — Persistent Data Preservation

**Audit result.** Every operational record except two already lives in the database (Supabase/InsForge)
or source control: accounts/profiles, auth identities, claims, conditions, service history, evidence,
documents, lay/buddy statements, appeals, consultations, subscription/payment IDs, supplemental
entitlements, referral rewards (on `users`/`referrals`), regulatory datasets (source), admin config,
site stats, document templates, and proprietary prompts/business logic (source). The **two ephemeral**
exceptions were the **affiliate store** (local JSON) and the **webhook idempotency ledger** (in-memory).

**`server/affiliateStore.ts` / `.vcn-data/affiliates.json` finding.** The committed file contained
**synthetic** data only — synthetic email domains and names, created by the Milestone-5 `test:stripe`
run writing to the runtime store (no real operational information; values were not printed). This was
nonetheless a defect: tests mutated the runtime file and it was committed. **Corrected:**
- Untracked `.vcn-data/affiliates.json` and added `.vcn-data/` to `.gitignore` (prevents future
  accidental commits of operational data).
- Tests now set `AFFILIATE_DATA_DIR` to a throwaway temp dir, so they never read/write runtime data.

**Durable persistence design (prepared, NOT applied).** Migrations add service-role-only tables:
`0002_stripe_webhook_events.sql`, `0003_affiliates.sql` (affiliates/clicks/referrals, 1:1 with the JSON
shapes; referral emails stored **masked only**). `server/affiliate/affiliateRepo.ts` provides a
provider-neutral `AffiliateRepository` + `SupabaseAffiliateRepository` + pure row mappers. Cutover
(making `affiliateStore` delegate by `BACKEND_PROVIDER`) is deferred until the migration is authorized +
applied; routes are unchanged to avoid an unapproved behavior change.

**Tests:** `test:affiliate-repo` (6) — row mapping, masked-email-only persistence, repo query shape.

**Browser-only persistence (noted, acceptable):** claim-builder drafts and session SSN live in
`localStorage`/`sessionStorage` (SSN session-only, stripped from localStorage). Server-persisted records
are in the DB; drafts are intentionally client-side.

---

## Part 3 — Security Audit

**Reviewed; status** (⟳ = hardened this milestone, ✓ = verified from prior milestones):
- Cross-user access / broken authz / privilege escalation — ✓ provider seams fail-secure; routes use
  `requireAuth`; server-controlled fields (role, tier, Stripe IDs) blocked from user updates.
- RLS bypass / excessive service-role — ✓ user-JWT clients under RLS; service-role confined to admin
  ops; `downloadUserFile` ownership-checked by prefix at the route (M5).
- Sensitive-field exposure via Data API — ✓ column-restricted grants in `rls-policies.sql`.
- Auth/session, password recovery — ✓ Supabase Auth primary; independent email templates added (M5).
- SSN / VA file number — ✓ SSN session-only, stripped from localStorage, redacted from logs (M4);
  not sent to AI or CRM.
- File-upload validation / unsafe refs / unauthorized downloads — ✓ owner-namespaced objects;
  cross-user/non-namespaced refs rejected (M5); `/objects` ownership-checked.
- API rate limiting — ✓ multiple `express-rate-limit` windows incl. AI limiter.
- XSS/injection — ✓ email templates HTML-escape user fields; client uses DOMPurify.
- Secret exposure / logs — ✓ redaction audit completed across M4–M6 (incl. raw-AI-response log removed
  from `parseDiagnosesFromResponse` this milestone).
- Prompt injection via uploaded docs / AI privacy / secure errors — ✓ strict diagnosis parsing rejects
  unsupported items; citations verified against source; sanitized error messages.
- CRM/email leakage — ⟳ **GoHighLevel strengthened** beyond keyword-deny to validated/enumerated
  controls: enumerated allowed **sources** and **tags**, validated email/phone, **explicit** consent
  (`marketingConsent === true` required; no implied consent), whitelist-only projection, nested-key
  scan. Medical/SSN/VA-claim/diagnosis/disability data cannot be transmitted (keys and values).

**Tests:** `test:ghl` (17), `test:email` (15), plus the suites above. No external calls.

*No HIPAA compliance, regulatory certification, or production security readiness is claimed from these
automated tests.*

---

## Part 4 — Dependency Remediation

`npm audit`: **9 → 8** findings after the only safe, non-breaking fix. `--force` NOT used; no breaking
changes introduced.

- **Applied:** `qs` pinned via `overrides` to `^6.16.3` (installed 6.17.2) — fixes a MODERATE DoS in the
  transitive `qs@6.14.4`. Non-breaking; lockfile integrity verified (`npm ls` clean).
- **Residual (dev-only, not production runtime):** `esbuild` / `@esbuild-kit/*` / `drizzle-kit`
  (MODERATE) — build/migration tooling; the only fix is a `drizzle-kit` **major downgrade** (breaking),
  deferred. Our top-level `esbuild` is 0.25.0.
- **Residual (isolated to the provider-gated InsForge SDK):** `@insforge/sdk` → `@insforge/shared-schemas`
  → **`zod@0.7.0`** (HIGH). Our **direct** `zod` is `3.25.76` (patched); the vulnerable copy is pulled
  only by the InsForge SDK, active only when `BACKEND_PROVIDER=insforge`. `zod-validation-error` (HIGH)
  fix is a major bump (breaking). **Production blocker:** fully resolved by completing InsForge removal
  (planned later milestone), not by a forced/ breaking update now.

---

## Part 5 — Performance & Operational Reliability

Reviewed; findings and safe changes:
- **AI concurrency + usage accounting** — M4 added timeout/abort, bounded retries, rate limit, token
  budget (input+output), and a concurrency gate; limits documented as per-process backstops. A durable,
  cross-instance control mirrors the webhook-ledger design (proposed; not built to avoid a new infra
  dependency without approval).
- **Large uploads / PDF / OCR** — chunked page processing with per-page accounting and status
  (M5/M6); provider-native OCR avoids a mandatory gateway.
- **DB pooling** — `server/db.ts` pool now bounded with env-overridable `max`/idle/connect timeouts
  (behavior-preserving; backs migrations/legacy access; runtime uses supabase-js/InsForge SDK).
- **Startup/graceful shutdown** — already present (`SIGTERM`/`SIGINT` → graceful shutdown; uncaught
  handlers).
- **Frontend bundle** — builds clean (~3.5s); chunk-size warning noted (code-splitting is a future
  optimization; no behavior/visual change made).
- **Retry/timeout** — AI retries/timeouts (M4); webhook retries via 5xx (M6).

Application behavior and visual presentation preserved.

---

## Part 6 — Consolidated Staging Verification Plan

Delivered as `docs/modernization/STAGING-VERIFICATION-RUNBOOK.md`: an ordered, owner-run procedure
(restore project → back up → verify config → approve additive migrations → deploy approved commit →
run offline+live tests → verify flows → verify restart persistence → record results/blockers), using
synthetic records and mocked integrations only.

---

## Test Results (offline)
```
tsc --noEmit ............................. 0 errors
guards/rls/atomic/providers/perms/analytics ... PASS
mapping (8) · adapter (25) ............... PASS
ai (21) · ai-content (4) · docengine (11) ... PASS
stripe (10) · ghl (17) · email (15) · affiliate-repo (6) ... PASS
phase2 · verifyDataset ................... PASS
client build ............................. OK
npm audit ................................ 8 (down from 9); 1 safe fix applied, rest documented
live suites (crud/isolation/docs) ........ PENDING (guarded; staging not resumed)
```

## Proposed Schema Changes (prepared, not applied)
- `migrations/0002_stripe_webhook_events.sql` — durable webhook idempotency ledger.
- `migrations/0003_affiliates.sql` — durable affiliate accounts/clicks/referrals.
Both additive and service-role-only; require separate authorization + staging-first application.

## Persistent Data Dependencies (remaining ephemeral)
Affiliate store (file) and webhook ledger (memory) until the above migrations + cutover are authorized.
Everything else persists in the database or source.

## Remaining Vulnerabilities / Production Blockers
1. InsForge SDK transitive `zod@0.7.0` (HIGH) — resolved by completing InsForge removal.
2. Durable webhook ledger + affiliate persistence need migrations applied + cutover enabled.
3. Shared cross-instance AI usage accounting still per-process.
4. Dev-only `esbuild`/`drizzle-kit` advisories (no non-breaking fix).

## New Checkpoint Commit
- Parts 1–2: `3c86f6e`
- Parts 3–6 + report: `11977a2` (latest)
- Branch `claude/vcn-modernization-1797979802`.

**Stop point:** Awaiting authorization before Milestone 7.
