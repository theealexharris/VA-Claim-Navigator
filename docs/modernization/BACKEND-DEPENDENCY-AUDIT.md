# VA Claim Navigator — Backend (Insforge) Dependency Audit

**Context:** Insforge **hosted** service closes **2027-03-31**. This audit maps every Insforge dependency and
what the shutdown affects. No infrastructure changes made. Source of truth: the codebase.

## Insforge dependency surface
| Area | How it's used | Code | Affected by shutdown? |
|---|---|---|---|
| **PostgreSQL database** | 12 logical tables via `insforge.database.from('…')` | `server/insforge-storage-service.ts`, `routes.ts` | **Yes** |
| **Authentication / customer accounts** | JWT auth: `createUser`, `signIn/signUp`, `signOut`, `getProfile/setProfile`, email verification, token verify | `server/insforge-auth.ts`, `insforge.ts` | **Yes** |
| **File storage** | Bucket `uploads` via `insforge.storage.from('uploads').upload(...)` | `server/insforge-storage.ts` | **Yes** |
| **AI integration (intelligent analysis engine)** | `insforge.ai.chat.completions.create` — gateway to `anthropic/claude-sonnet-4.5`, `openai/gpt-4o-mini`, `x-ai/grok-4.1-fast`, `deepseek/…` | `server/ai-service.ts` | **Yes** (gateway only) |
| **Edge functions** | **Not used** — only `edgeFunctionToken` passthrough to authenticate the SDK client | `server/insforge.ts` | No |
| **User permissions** | App-level: `requireInsforgeAuth()` + `isAdmin()` allowlist; enforced in Express | `insforge-auth.ts`, `regulatoryRoutes.ts` | Logic stays; only token verification swaps |
| **Session management** | JWT access/refresh tokens verified server-side; sessions are stateless | `insforge-auth.ts`, `routes.ts` | **Yes** (token issuer swaps) |
| **Regulatory data (38 C.F.R. Part 4)** | **Committed JSON file in the repo**, not Insforge | `server/regulatory/data/38cfr-part4.json` | **No — unaffected** |
| **Document processing (DOCX/PDF, narrative, Master Evidence Index)** | In-process (`docx`, `pdf-lib`); session-only | `server/documents/*` | **No — unaffected** |
| **Affiliate/referral data dir** | File-based (`AFFILIATE_DATA_DIR`) + `referrals` table | `server/*` | Partial (table yes; files no) |

### Database tables (all mirrored as PostgreSQL `pgTable` in `shared/schema.ts` — migration-ready)
`users`, `service_history`, `medical_conditions`, `claims`, `appeals`, `lay_statements`,
`buddy_statements`, `documents`, `consultations`, `referrals`, `uploads`, `site_stats`.

> **Important:** the app already carries a **Drizzle ORM PostgreSQL schema** for these tables. The data model
> is standard Postgres, so moving to any Postgres-based backend (Supabase, self-hosted, Render Postgres) does
> **not** require redesigning the schema.

### Environment variables tied to Insforge
`INSFORGE_API_BASE_URL`, `INSFORGE_ANON_KEY`, `INSFORGE_API_KEY`. (Full env inventory in
`.env.staging.example` / `RENDER-STAGING-RUNBOOK.md`.)

### External AI dependency (Priority-1 "external AI integrations")
The intelligent analysis engine calls Insforge's **AI gateway**, which proxies to external models
(Anthropic/OpenAI/xAI/DeepSeek). After shutdown this must be replaced with **direct provider access**
(provider API key, or an LLM gateway such as OpenRouter). The regulatory subsystem does **not** use AI —
citations come from the verified dataset.

## What breaks on 2027-03-31 vs. what survives
**Breaks (needs migration):** customer accounts/auth, the 12 DB tables, the `uploads` file storage, the AI
gateway, and JWT session issuance.
**Survives (no migration):** the 38 C.F.R. Part 4 regulatory dataset (file), DOCX/PDF export, narrative
builder, Master Evidence Index, original statement templates, compliance docs, the redesigned site/dashboard
UI, and all business logic. These are the preserved IP.

## Isolation boundaries already in place
- Restricted individualized-claims model (`PRODUCTION_RESTRICTED`) is imported by **no route**.
- Admin routes are deny-by-default; legacy data routes are auth-gated (verified at runtime, 401 without token).
- No pricing/Stripe/billing/checkout or GoHighLevel coupling to the Insforge migration.

## Migration seam (recommended architecture)
Introduce a thin **data-access + auth + storage adapter layer** behind the current call sites
(`insforge-storage-service.ts`, `insforge-auth.ts`, `insforge-storage.ts`, `ai-service.ts`). The rest of the
app (routes, UI, document engine, regulatory subsystem) stays unchanged — preserving IP and minimizing
redevelopment. See `BACKEND-MIGRATION-RECOMMENDATION.md`.
