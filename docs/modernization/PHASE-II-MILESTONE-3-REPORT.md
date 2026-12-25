# VA Claim Navigator — Phase II · Milestone 3 Report (Independent AI Architecture)

**Branch:** `claude/vcn-modernization-1797979802` · **Scope:** provider-neutral AI service (Anthropic
primary / OpenAI secondary / mock / disabled), routing all AI through it, usage/security controls.
**No** production change, merge, DB reset/migrate/reseed, Render resume, paid resource, **real AI key
or external AI call**, or Stripe/GHL/email/analytics change. Synthetic data + mocked AI only.
Also finalizes Milestone 2 per the review of `2860f38`. Hold for approval before Milestone 4.

## 1. Part 1 — Milestone 2 finalization
- Corrected the two inaccurate fixtures: `service_history` → `branch`/`component`/`dateEntered`
  (+ nested `deployments`); `consultations` → `consultationType`/`scheduledDate`/`scheduledTime`.
- Expanded `test:adapter` to **all eight** veteran-data tables (25 checks): required snake_case columns
  on create, camelCase returns, partial-update mapping, nested-JSON round-trip, list parity, and that
  reads/writes use the **user-token** client (RLS), not admin.
- Added **guarded live CRUD suite** `test:crud` (`server/supabase/testCrudLive.ts`): full
  create/read/update/list/delete + cross-user ownership for every table over the real REST API, with
  **synthetic accounts only**. PENDING-by-default (prints PENDING, exits 0 unless `BASE_URL` + staging
  creds are set), `assertStagingTarget()` refuses non-staging, cleanup deletes **only** ids this run
  created, and on failure it **diagnoses/reports** — it never auto-runs permission repair.

## 2. Part 2 — Independent AI architecture
New module `server/ai/`:
| File | Role |
|------|------|
| `types.ts` | `AIProvider` interface, `AIMessage`, typed errors (`AIDisabledError`, `AIConfigError`, `AIUnavailableError`, `AIValidationError`, `AIBudgetError`) |
| `config.ts` | env-driven provider selection + controls; `CROSS_PROVIDER_FAILOVER_ENABLED = false` (hard off) |
| `providers/mock.ts` | deterministic offline provider (ok/malformed/timeout/unavailable/unauthorized) |
| `providers/insforge.ts` | wraps the existing InsForge gateway — **production path preserved** |
| `providers/anthropic.ts` | **primary**; inert without `ANTHROPIC_API_KEY` (fails closed) |
| `providers/openai.ts` | **secondary**; inert without `OPENAI_API_KEY` (fails closed) |
| `index.ts` | `aiComplete()` orchestrator: selection, timeout, bounded retry (same provider only), rate limit, token budget, output validation, **redacted** metadata logging; `isAIAvailable()`; test seam |

**Requirements met:** (1) InsForge AI no longer mandatory in Supabase mode — unset `AI_PROVIDER` on the
Supabase backend resolves to **disabled** (fail closed), never a silent InsForge fallback; (2–3)
centralized interface, and `server/ai-service.ts`'s single low-level `aiChat()` now delegates to
`aiComplete()` — **all six `/api/ai/*` features** flow through it with prompts/logic unchanged;
(4) all proprietary prompts, regulatory data, templates, and claim logic untouched; (5) model lists are
env-configurable (`AI_FAST_MODELS`/`AI_SMART_MODELS`), not hardcoded at call sites; (6) standardized
timeout (`AI_TIMEOUT_MS`), retry limit (`AI_MAX_RETRIES`, within one provider), output validation, and
error mapping; (7) usage/cost controls — `AI_RATE_LIMIT_PER_MIN`, `AI_TOKEN_BUDGET`, `AI_MAX_TOKENS_CAP`;
(8) the mock never fabricates citations and the regulatory subsystem remains dataset-sourced (no AI);
(9) submitting medical records to AI now **requires authentication** (`/api/ai/analyze-medical-records`
changed `optionalAuth`→`requireAuth`); (10) only redacted metadata is logged — never prompt/response
content, PII, or credentials; (11) cross-provider failover **disabled** by constant; (12) all AI config
and keys are server-side env only.

**Behavior change to note:** `/api/ai/analyze-medical-records` now requires a logged-in user (was
optional). This aligns with requirements 9–10 (PHI to an AI provider must be authenticated).

## 3. Files modified / added
- **Added:** `server/ai/{types,config,index}.ts`, `server/ai/providers/{mock,insforge,anthropic,openai}.ts`,
  `server/ai/testAIProvider.ts`, `server/supabase/testCrudLive.ts`.
- **Modified:** `server/ai-service.ts` (delegate `aiChat`→`aiComplete`; gate streaming to InsForge;
  no top-level InsForge import), `server/routes.ts` (provider-aware AI gate + auth on analyze),
  `server/supabase/testAdapterMapping.ts` (8-table coverage, fixed fixtures), `package.json`
  (`test:crud`, `test:ai`), `.env.staging.example` (AI vars), checkpoint doc.

## 4. Test results (executed this session — offline, no external AI calls)
```
tsc --noEmit ........................ 0 errors
test:guards / rls / atomic / providers(11) / perms / analytics ... ALL PASS
test:mapping ........................ ALL PASS (8)
test:adapter ........................ ALL PASS (25, all 8 tables)
test:ai ............................. ALL PASS (17)  [disabled, mock, malformed, timeout,
                                         unavailable, unauthorized, rate/budget/token-cap,
                                         inert real providers, service-function routing]
test:crud ........................... PENDING (guarded; not executed — no staging creds)
verifyDataset / testPhase2 .......... ALL PASS
client build (vite) ................. OK
```
Live suites (`test:isolation`, `test:docs`, `test:crud`) remain **PENDING** owner-run steps (service
not resumed). No real external AI request was made at any point (mock provider only; Anthropic/OpenAI
are inert without keys and fail closed).

## 5. Security findings
- AI fails **closed** when unconfigured; no silent InsForge fallback in Supabase mode.
- No prompt/response/PII/credentials in logs (redacted metadata only).
- Medical-record analysis now authenticated; document retrieval routes already enforce ownership/RLS.
- Real providers cannot make unauthenticated calls — `complete()` throws `AIConfigError` before any
  network I/O when the key is absent.
- Cross-provider failover disabled by constant (requires code change + security review to enable).

## 6. Remaining InsForge dependency inventory (post-M3)
| Dependency | Location | Status |
|------------|----------|--------|
| AI gateway (runtime, Supabase mode) | — | **Removed as mandatory** — abstraction + disabled/mock/real providers |
| AI streaming (`streamFeatureResearch`) | `ai-service.ts` | InsForge-only, **gated**: fails closed on other providers (non-streaming path is provider-neutral) |
| InsForge AI provider wrapper | `ai/providers/insforge.ts` | **Intentionally retained** (production compatibility) |
| Auth (production path) | `insforge-auth.ts`, `auth-provider.ts` | Retained; Supabase gated |
| Data layer (production path) | `insforge-storage-service.ts`, `storage-provider.ts` | Retained; Supabase gated |
| File storage (production path) | `insforge-storage.ts`, `index.ts`, `routes.ts` (`serveFile`) | Retained; Supabase gated |
| SDK client | `insforge.ts` | Retained (used by production path + InsForge AI provider) |
| Config gate | `routes.ts` (`isInsforgeAnonKeyConfigured` — auth config only) | Retained (production auth) |
| CSP host `*.insforge.com` | `index.ts` | Retained; tighten at production cutover |
| Client token key names | `client/src/lib/api-helpers.ts` | Cosmetic only (localStorage key names) |
| Stripe / GoHighLevel | `stripeClient.ts`, `webhookHandlers.ts` | Incidental refs; out of scope / inactive |

> Net: **no remaining *mandatory* InsForge dependency for AI in Supabase mode.** The remaining refs are
> the deliberately-preserved InsForge **production** path (auth/data/storage/AI), gated behind
> `BACKEND_PROVIDER`, to be removed only at an authorized production cutover (Milestones 7–8).

## 7. Outstanding steps before Milestone 4
1. Owner approval to **activate** a real AI provider (set `ANTHROPIC_API_KEY`, optional `OPENAI_API_KEY`
   server-side) — not required for staging validation with the mock provider.
2. Owner-run live suites (`test:isolation`, `test:docs`, `test:crud`) against resumed staging.
3. Milestone 4 (document-engine validation) go-ahead — held.

## 8. Owner verification (PowerShell) — offline, no DB/deploy
```powershell
Set-Location "C:\Users\Alex Harris\VA-Claim-Navigator-staging-local"
git fetch origin claude/vcn-modernization-1797979802
git checkout claude/vcn-modernization-1797979802
git pull --ff-only origin claude/vcn-modernization-1797979802
npm install
npx tsc --noEmit
npm run test:ai        # 17 checks, no external calls
npm run test:adapter   # 25 checks, all 8 tables
npm run test:mapping
$env:AI_PROVIDER = "mock"   # keep AI offline for local checks
# Live (requires rotated staging creds + running service; synthetic accounts only):
# npm run test:crud ; npm run test:isolation ; npm run test:docs
```

---
*Milestone 3 deliverable. Awaiting authorization before Milestone 4. No infrastructure, database,
production, or paid-AI changes were made; no external AI request occurred.*
