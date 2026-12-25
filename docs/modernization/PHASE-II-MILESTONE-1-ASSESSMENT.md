# VA Claim Navigator — Phase II · Milestone 1 Assessment

**Status:** Recovery + dependency audit + readiness assessment. **No** Render resume, deploy, migration,
reseed, or database change performed. Hold for owner approval before Milestone 2.

## 1. Recovery — CONFIRMED
- Dev branch `claude/vcn-modernization-1797979802` checked out at checkpoint
  **`7f31130ff6243255997512aa1429fbb84ae02bbd`** (matches the authorized shutdown checkpoint exactly).
- Production baseline `main` untouched (last recorded `dd65bbc`); no PR/merge/deploy from this work.
- Container was restarted (ephemeral disk): `node_modules` is **not installed** and no process is
  running. All source is intact from the remote. Historical *runtime* results below are from prior
  verified sessions and are treated as historical, not current runtime proof.

## 2. Previously completed work — recorded as VERIFIED (historical)
Auth adapter, 11 tables + RLS, Data-API permission hardening, synthetic accounts, private `uploads`
bucket, per-user storage isolation, SSL validation, credential rotation, live customer-isolation suite
PASS, 14-check document-isolation suite PASS, analytics-disabled staging build, Render staging deploy,
remote 200/401/401. **Not** re-executed this milestone (no reset/remigrate/reseed per directive).

## 3. InsForge → Supabase dependency matrix (code-level, verified against source)

| # | Area | Current implementation | Supabase replacement | Status | Remaining change | Security note |
|---|------|------------------------|----------------------|--------|------------------|---------------|
| 1 | **Auth / sessions** | `insforge-auth.ts` | `supabase/auth.ts` + `auth-ops.ts`, selected by `auth-provider.ts` on `BACKEND_PROVIDER` | **Completed** | none | Fail-secure; no silent fallback |
| 2 | **Data layer (12 tables)** | `insforge-storage-service.ts` | `SupabaseStorageService` via `storage-provider.ts`; RLS + camelCase field mapping | **Completed** | none | RLS + per-user isolation verified historically |
| 3 | **File storage (uploads/objects)** | `insforge-storage.ts` | `supabase/storage.ts` (namespaced `u/<id>/`, auth-required upload, temp cleanup) | **Completed** | none | Non-namespaced `/objects` 404 in Supabase mode |
| 4 | **AI engine** | `ai-service.ts` hardcodes `import { insforge }`; routes gate on `isInsforgeAnonKeyConfigured()` | **none yet** | **Pending (blocker)** | New provider-neutral AI interface + mock provider; gate on `BACKEND_PROVIDER` | Must NOT send real PHI to any external model without approval |
| 5 | **AI routes (6)** | `/api/ai/{research,condition-guidance,generate-lay-statement,generate-buddy-statement,generate-claim-memorandum,analyze-medical-records}` → InsForge | route through new AI interface | **Pending** | Replace InsForge config check; 503 in Supabase mode today | Keep `aiLimiter` rate limits |
| 6 | **SDK imports** | `server/insforge.ts`, `getAuthenticatedClient` | Supabase clients exist | **Partially migrated** | AI + prod-path call sites still import it | Retained for production path |
| 7 | **Env vars** | `INSFORGE_API_BASE_URL/ANON_KEY/API_KEY` | `SUPABASE_*`, `DATABASE_URL`, JWKS | **Completed (staging)** | AI provider key var (TBD, unset) | No secrets in repo |
| 8 | **Stripe** | `stripeClient.ts` (3 incidental insforge refs), `webhookHandlers.ts` (2) | n/a — provider-independent | **Intentionally retained** | none | Do not modify billing |
| 9 | **GoHighLevel** | prepared, inactive (`GHL_ENABLED` unset) | n/a | **Intentionally retained/inactive** | none | Stays inactive |
| 10 | **Document engines (DOCX/PDF/MEI)** | in-process `server/documents/*` | provider-independent | **Unaffected IP** | validate end-to-end (M4) | No local temp leak (verified in staging) |
| 11 | **Regulatory dataset (38 CFR Pt 4)** | committed JSON | provider-independent | **Unaffected IP** | none | No AI-generated citations |
| 12 | **Client token storage** | localStorage keys `insforge_access_token`/`_refresh_token` | token-issuer-agnostic (works as-is) | **Cosmetic only** | optional rename | No functional dependency |
| 13 | **DB (Drizzle)** | `db.ts` optional, migrations only | Supabase Postgres | **Completed/optional** | none | Not in customer request path |
| 14 | **CSP** | `index.ts` allows `*.insforge.com` | add provider host when chosen | **Retained for prod** | add AI host at cutover | Tighten at production cutover |

**Classification summary:** Completed = auth, data layer, file storage, env (staging), DB. Partially
migrated = InsForge SDK surface (AI + prod-path only). **Pending = the AI engine and its 6 routes.**
Intentionally retained for production compatibility = InsForge prod auth/data/storage path, Stripe,
GoHighLevel, CSP host.

## 4. What is complete vs. incomplete
**Complete (code wired + historically verified):** provider selection for auth, data, and file storage;
RLS + Data-API grants; per-user isolation; namespaced storage with auth-required upload; analytics
build gate; owner-only staging lock; closed registration; staging deploy + remote security checks.

**Incomplete / not yet started:**
- **AI engine migration** (no provider seam) — AI features return 503 under Supabase.
- **Independent AI provider interface + mock provider** (Milestone 3).
- **Full document-engine lifecycle validation under Supabase** against synthetic data (Milestone 4).
- **Business-integration test harness** (Stripe sandbox, GHL mock, transactional email mock) (M5).
- **Security/perf remediation** incl. the 9 residual dependency vulnerabilities (M6) — *not re-counted
  this milestone; requires `npm install` + `npm audit`, deferred to M6*.
- **Production data-migration runbook** (design only) (M7).
- **Current runtime re-verification** on the resumed service (requires owner-authorized resume).

## 5. Highest-priority migration blockers (in order)
1. **AI engine is InsForge-bound** — single largest gap; blocks Intelligent Claim Builder, narrative
   builder, medical-evidence analysis, and all `/api/ai/*` features in Supabase mode.
2. **No provider-neutral AI abstraction** — needs the same `BACKEND_PROVIDER`-style seam auth/storage
   already use, plus a **mock provider** so the pipeline is testable with zero external calls/cost.
3. **AI route config gating** still checks `isInsforgeAnonKeyConfigured()` regardless of provider.
4. **Provider decision + credential** for live AI (OpenAI vs Anthropic) — **requires owner approval**;
   until then, mock provider only.

## 6. Proposed code changes — implementation order (Milestone 2 → 3)
1. **M2 — Supabase functional completion (no AI):** confirm all 14 service areas route through the
   provider seam; add any missing adapter methods (supplemental claims, entitlement/admin checks);
   verify no service-role usage leaks into customer routes; confirm consistent camelCase field mapping
   across every service (extend the mapping audit beyond the 6 getters already fixed).
2. **M3 — Independent AI architecture:** introduce `server/ai/provider.ts` (interface: `chat()`,
   `analyze()`), implementations `insforge-ai`, `mock-ai`, and stubs for `anthropic`/`openai`
   (inactive until approved); refactor `ai-service.ts` to consume the interface; gate route config
   checks on `BACKEND_PROVIDER`; add usage limits, server-side credentials, error handling, and a
   mock-provider test. **No paid provider activated without approval.**
3. Each with regression tests + commit + hash, holding between major milestones.

## 7. Estimated effort (relative, engineering)
| Milestone | Scope | Est. effort |
|---|---|---|
| M2 Supabase functional completion | adapter gaps + field-mapping audit + authz tests | **S–M** (1 focused session) |
| M3 Independent AI architecture | provider seam + mock + 6 routes + tests | **M–L** (1–2 sessions) |
| M4 Document-engine validation | synthetic lifecycle 1–12 | **M** |
| M5 Business-integration testing | Stripe sandbox / GHL mock / email mock | **M** |
| M6 Security + perf remediation | 9 vulns + authz/RLS/perf | **M–L** |
| M7 Production migration rehearsal | runbook + dry-run + rollback | **L** |
| M8 Readiness + cutover proposal | checklist + proposal | **S–M** |

## 8. Decisions required from you
1. **AI provider** for the independent engine: **Anthropic**, **OpenAI**, both (failover), or
   **mock-only** for now. (No paid provider is wired or called until you approve.)
2. **PHI boundary:** confirm that, even after a provider is approved, real veteran medical/personal data
   must **not** be transmitted externally until a separate explicit approval. (Assumed yes.)
3. **M2 scope confirmation:** proceed with Supabase functional completion (no AI, no DB changes,
   synthetic-only) as the next milestone?
4. **Dependency remediation window:** okay to defer the 9-vuln re-audit to M6 (requires `npm install`)?

---
*Milestone 1 deliverable. Awaiting approval before Milestone 2. No infrastructure, database, or
production changes were made.*
