# Phase II — Milestone 7 Report
## Final Persistence Integration, Consolidated Staging Preparation & Production Migration Rehearsal

**Project:** VA Claim Navigator · **Owner:** Alexander M. Harris (Pinnacle AI Consulting)
**Date:** 2026-12-26 · **Branch:** `claude/vcn-modernization-1797979802` · **Continued from:** `304f623`

> Restrictions honored: no production deployment/merge, no real customer-data transfer, no migration
> execution, no Render resumption, no paid-resource activation, no external AI calls, no live payments,
> no real veteran records, no deletion of InsForge resources, no destructive operations. All validation
> OFFLINE with synthetic fixtures + mocked transports. **No HIPAA/production-security readiness is
> claimed from automated tests.**

---

## Part 1 — Finalized M6 corrections

| # | Finding | Resolution | Tests |
|---|---------|-----------|-------|
| 1 | Durable ledger prepared but not wired | `getWebhookLedger()` selects the DURABLE Supabase ledger when `BACKEND_PROVIDER=supabase` | test:ledger |
| 2 | Affiliate repo prepared but routes used the file store | New `AffiliateService` seam; all affiliate routes + webhook now go through it (file vs Supabase by provider) | test:affiliate-service |
| 3 | Claim→side-effects→commit not fully atomic (interruption) | LEASE-based recovery re-claims a stale `processing` row; entitlement/commission side effects made idempotent (conversion keyed by Stripe event id) | test:ledger, test:affiliate-service, test:stripe |
| 4 | Ledger treated DB errors as duplicates; unchecked update/delete | DB errors raise `LedgerUnavailableError` (→ retry), never "duplicate"; markDone/release verify writes | test:ledger |
| 5 | `status==='complete'` accepted as payment | Require explicit `payment_status` paid/no_payment_required; complete-but-unpaid grants nothing | test:stripe |
| 6 | Subscription association not checked vs stored customer | Verify the user's STORED `stripe_customer_id`; mismatch ignored | test:stripe |
| 7 | Repo read errors could look like missing/empty | Repo reads throw `AffiliateRepositoryError`; routes return 503 (never masquerade as 401/empty) | test:affiliate-service |

**No silent fallback:** in the Supabase backend both the webhook ledger and the affiliate service
REQUIRE the durable client and throw if it is unavailable, rather than quietly using memory/file.
**Full affiliate integration:** account creation, authentication, profile/password updates, referral
codes, click tracking, conversion records, commission calculation, stats, and admin listing all flow
through the service; the file backend preserves existing records, password hashes, codes, and
commercial terms unchanged. Migrations NOT applied.

## Part 2 — Non-destructive migration preparation
- Reviewed + extended `migrations/0002_stripe_webhook_events.sql` (added `claimed_at` lease column) and
  `migrations/0003_affiliates.sql` (added unique `source_event_id` idempotency column). Both additive,
  transactional, RLS-enabled, service-role only.
- Added rollback migrations `*.down.sql` for each.
- **Guarded runner** `server/migrations/runMigrations.ts` (DRY-RUN by default): additive-only +
  transactional validation, staging-identity validation (refuses wrong/production refs), hard confirm
  gate (`MIGRATION_CONFIRM=APPLY_STAGING`), BEFORE/AFTER schema + privilege snapshots, service-role-only
  verification, and `--rollback`. Pure guards in `server/migrations/guards.ts`.
- Regression: `test:migration-guards` (7 checks offline; disposable-DB apply+rollback runs when
  `PGTEST_URL` is set). **Migrations are NOT executed against the owner's project.**

## Part 3 — Production data preservation plan
Delivered in `docs/modernization/PRODUCTION-DATA-MIGRATION-PLAN.md`: full inventory of all 11 data
domains, Render-filesystem + browser-only data identification, an auth/password-migration strategy
(portable-hash preferred, secure password-reset fallback) that preserves every `user.id` and
relationship, and encrypted-backup / secure-export / checksum / record-count-reconciliation / restore
procedures. No real veteran data transferred.

## Part 4 — Production migration rehearsal utility
`server/migration/rehearsal.ts` — a provider-neutral engine with dry-run, source/dest validation,
duplicate prevention, FK verification, storage-object checksum parity, incremental migration,
resume-after-failure, redacted reconciliation reports, and a safe rollback that removes only ids a run
created and protects post-cutover records. Rehearsed on synthetic fixtures only: `test:rehearsal`
(10 checks).

## Part 5 — InsForge dependency removal (prepared)
`@insforge/sdk` is isolated to ONE wrapper module (`server/insforge.ts`). All 4 HIGH production audit
findings come from its `zod@0.7.0` chain (our direct zod is patched). The plan documents a Supabase-only
deployment path (dynamic-import gating → Supabase-only bundle → `npm uninstall @insforge/sdk`) that
clears every HIGH finding while preserving the production branch and legacy rollback. InsForge account/
resources are NOT deleted. See the migration plan doc for the full inventory + blockers.

## Part 6 — Owner-run staging procedure (PowerShell)
`docs/modernization/STAGING-VERIFICATION-RUNBOOK.md` rewritten as 14 single-step Windows PowerShell
blocks (git ff-only refresh → branch/commit verify → Supabase resume → secure credential check →
encrypted backups → restore drill → guarded migrations → durable persistence → Render manual deploy →
integrations-off/AI-mock confirm → full offline+live suites → browser workflows → restart-persistence →
record blockers). Unix `VAR=... npm` assignments and multi-script npm lines converted to valid
PowerShell (`$env:NAME = "..."`). Not executed.

## Test Results (offline)
```
tsc --noEmit ............................................. 0 errors
ledger(5) · affiliate-service(9) · stripe(14) ............ PASS
migration-guards(7) · rehearsal(10) ...................... PASS
guards/rls/atomic/providers/perms/analytics ............. PASS
mapping · adapter · ai · ai-content · docengine .......... PASS
ghl · email · affiliate-repo · phase2 · verifyDataset .... PASS
client build ............................................. OK
npm audit ................................................ 8 (4 moderate dev-only, 4 high InsForge-SDK)
live suites (crud/isolation/docs) ........................ PENDING (guarded; staging not resumed)
```

## New artifacts
- Code: `server/affiliate/affiliateService.ts`, `server/migrations/{guards,runMigrations}.ts`,
  `server/migration/rehearsal.ts`; ledger/handler/repo/routes corrections; `stripeClient` test seam.
- SQL: migration `claimed_at` + `source_event_id`; `0002/0003 *.down.sql`.
- Tests: `test:ledger`, `test:affiliate-service`, `test:migration-guards`, `test:rehearsal`; extended `test:stripe`.
- Docs: this report; `PRODUCTION-DATA-MIGRATION-PLAN.md`; rewritten `STAGING-VERIFICATION-RUNBOOK.md`;
  updated `STAGING-SHUTDOWN-CHECKPOINT.md`.

## Remaining production blockers
1. InsForge SDK `zod@0.7.0` (HIGH ×4) — cleared by the Supabase-only path / InsForge removal.
2. Apply migrations 0002/0003 to staging + enable durable persistence (owner-authorized).
3. Real `SourceStore`/`DestStore` adapters for the migration engine (synthetic-only today).
4. Shared cross-instance AI usage accounting still per-process.
5. Dev-only `esbuild`/`drizzle-kit` advisories (no non-breaking fix).

## New Checkpoint Commit
- Part 1: `4386f09`
- Parts 2–6 + report: `e8f1a07` (latest)
- Branch `claude/vcn-modernization-1797979802`.

**Stop point:** Awaiting authorization before Staging Verification / Milestone 8.
