# VA Claim Navigator — Backend Migration Recommendation

**Trigger:** Insforge **hosted** service closes **2027-03-31**. Insforge is open-source (Apache-2.0) and
**self-hostable via Docker Compose** ([github.com/InsForge/InsForge](https://github.com/InsForge/InsForge));
both Insforge and Supabase are PostgreSQL-based. Goal: **minimize redevelopment, preserve IP**, no data loss.

> All three options keep the preserved IP untouched (regulatory dataset file, document engine, templates,
> Master Evidence Index, compliance docs, UI). They differ only in the backend behind the adapter seam
> (`insforge-auth.ts`, `insforge-storage*.ts`, `ai-service.ts`). The **AI gateway must be replaced with
> direct provider access** (provider key or an LLM gateway like OpenRouter) in **every** option.

## Option A — Self-host Insforge (Docker) on your infrastructure
1. **Monthly cost:** ~$15–40 (Render private service/Docker ~$7–25 + managed Postgres ~$6–19 + storage), or a
   single VPS ~$5–20.
2. **Migration complexity:** **Lowest.** Same SDK, same API surface — little/no application-code change.
3. **Compatibility:** **Highest** — identical API; `INSFORGE_API_BASE_URL` just points at your instance.
4. **Auth/account migration:** Move the auth DB to your instance; accounts preserved; no password reset needed
   if the same auth store is carried over.
5. **DB/storage migration:** Postgres dump → restore into self-hosted Postgres; copy the `uploads` bucket.
6. **Security/privacy:** You control the host, network, encryption, backups (more control, more responsibility).
7. **Ongoing maintenance:** **Highest** — you run upgrades, patching, backups, uptime for the Insforge stack.
8. **Risk to functionality:** **Lowest** short-term; medium long-term (depends on continued OSS maintenance).
9. **Implementation time:** **~days** (stand up stack, migrate data, repoint env, test).
10. **Role:** Best **bridge** to remove the 2027 deadline risk with near-zero code change; viable long-term if
    you accept ops ownership.

## Option B — Managed Supabase (recommended long-term target)
1. **Monthly cost:** Free tier (500 MB DB / 1 GB storage — fits today's 0.40 GB but tight) → **Pro $25/mo**
   (8 GB DB / 100 GB storage) recommended for headroom.
2. **Migration complexity:** **Medium** — add a Supabase adapter behind the seam; swap SDK calls.
3. **Compatibility:** **High** — Postgres + Auth + Storage parity; the existing **Drizzle Postgres schema maps
   directly** (`shared/schema.ts`). Supabase also has Edge Functions (not needed here).
4. **Auth/account migration:** Export users → Supabase Auth. If bcrypt hashes are compatible, import directly;
   else a **secure password-reset-at-cutover** flow. RLS policies replace app-level checks (or keep both).
5. **DB/storage migration:** `pg_dump`/`pg_restore` into Supabase Postgres; move `uploads` to a Supabase
   Storage bucket (adapter updates the storage calls).
6. **Security/privacy:** Managed, SOC-2; add **Row-Level Security** for DB-enforced per-user isolation (a
   security upgrade over app-only checks).
7. **Ongoing maintenance:** **Low** — fully managed (backups, patching, scaling).
8. **Risk to functionality:** Medium during cutover; low after. Adapter isolates blast radius.
9. **Implementation time:** **~2–4 weeks** (adapter + auth/storage migration + AI swap + E2E tests).
10. **Role:** **Recommended durable, managed home** with the least ongoing burden.

## Option C — Render-hosted components (Render Postgres + custom auth + storage)
1. **Monthly cost:** ~$7–25 (Render Postgres $6–19 + existing web service + object storage ~$1–5).
2. **Migration complexity:** **Highest** — you must **build/integrate auth** (e.g., Lucia/Auth.js/Clerk) and a
   storage layer; most new code.
3. **Compatibility:** DB high (Drizzle schema fits Render Postgres); **auth/storage must be re-implemented**.
4. **Auth/account migration:** Build the auth system, then import users; password-reset-at-cutover likely.
5. **DB/storage migration:** `pg_dump`→Render Postgres; `uploads`→S3-compatible store; rewrite storage calls.
6. **Security/privacy:** You own more of the stack (auth especially) — more surface to secure correctly.
7. **Ongoing maintenance:** Medium–high (you maintain the auth integration).
8. **Risk to functionality:** **Highest** — most redevelopment, so most regression risk; contradicts the
   "minimize redevelopment" goal.
9. **Implementation time:** **~3–6 weeks**.
10. **Role:** Keeps everything in Render, but the auth rebuild makes it the costliest in effort/risk.

## Recommendation
**Two-step, lowest-risk path that preserves IP and minimizes redevelopment:**
1. **Now → remove the deadline risk:** **Option A — self-host Insforge (Docker)** in your Render Pro
   workspace. Near-zero code change; repoint `INSFORGE_API_BASE_URL`/keys. This also provides the **isolated
   staging backend** (Priority 4) without a new paid hosted Insforge project.
2. **Over 2026 → durable managed home:** evaluate/execute **Option B — Supabase** behind a thin adapter, with
   Row-Level Security for stronger data isolation. Migrate on your timeline, well before 2027-03-31.
3. **Independent of the above:** replace the **AI gateway** with direct provider access (OpenRouter or a
   provider key) so the intelligent analysis engine keeps working post-shutdown. Regulatory citations are
   unaffected (file-based, no AI).

**Why not C as primary:** rebuilding auth is the largest redevelopment and regression risk — contrary to the
cost/IP-preservation priority.

## Guardrails
No infrastructure changes, no production data migration, no paid resources, and no changes to
pricing/Stripe/billing/checkout/GoHighLevel or the live site will occur **without owner authorization**. This
is a plan; execution follows your approval of a chosen option.

## Sources
- Insforge repo & self-host (Apache-2.0, Docker Compose): https://github.com/InsForge/InsForge
- Insforge vs Supabase (both PostgreSQL/open source): https://sealos.io/blog/insforge-vs-supabase/
