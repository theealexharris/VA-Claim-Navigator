# VA Claim Navigator — Production Data Preservation & Migration Plan (M7 Parts 3–5)

**Owner:** Alexander M. Harris (Pinnacle AI Consulting) · **Date:** 2026-12-26
**Scope:** plan only. **No real veteran data is transferred at this stage.** Migrations are not executed.
Production (InsForge) stays live; the legacy rollback path is preserved.

> ## ⚠️ MANDATORY INFRASTRUCTURE PRESERVATION DIRECTIVE (owner, 2026-12-26)
> **Do NOT remove, uninstall, disable, decommission, or delete InsForge or any existing InsForge
> dependencies, SDKs, databases, authentication services, storage resources, credentials, integrations,
> or production configurations.** Maintain **dual-backend compatibility** between InsForge and Supabase.
> InsForge must remain operational until ALL of the following, in order: (1) owner authorizes the paid
> Supabase upgrade; (2) complete production backups created and verified; (3) all production data, auth
> accounts, documents, and business records successfully migrated; (4) functional, security, and
> data-reconciliation tests pass; (5) production cutover AND rollback capability verified; (6) owner
> SEPARATELY authorizes InsForge retirement.
>
> Consequently, Part 5 below ("InsForge dependency removal") is **PREPARATION ONLY**. The dynamic-import
> gating, Supabase-only bundle, and `npm uninstall @insforge/sdk` steps are NOT to be executed until
> step 6 is separately authorized. Do not modify production infrastructure or activate paid services.

---

## Part 3 — Production data inventory & preservation plan

### 1. Data domains to preserve (InsForge → Supabase)
| # | Domain | Source today | Sensitivity | Migration notes |
|---|--------|--------------|-------------|-----------------|
| 1 | Customer accounts & auth identities | InsForge Auth | High (credentials) | See §3 (identity/password strategy). Preserve `user.id`. |
| 2 | User profile information | `users` table | PII | 1:1 by id; column-mapped. |
| 3 | Claims & medical conditions | `claims`, `conditions` | PHI-like | FK → users.id; migrate after users. |
| 4 | Military service history | service tables | PII | FK → users.id. |
| 5 | Veteran documents & Evidence Vault files | object storage + metadata rows | PHI-like | Metadata rows + storage objects; checksum each object (§4). |
| 6 | Appeals, consultations, statements | respective tables | PHI-like | FK → users.id / claims.id. |
| 7 | Stripe customer & subscription associations | `users.stripe_customer_id`, `stripe_subscription_id` | Financial | Preserve verbatim; webhook ownership now checks stored customer id (M7 #6). |
| 8 | Purchased entitlements & supplemental quotas | `users.subscription_tier`, supplemental counters | Financial | Preserve exactly; no re-grant. |
| 9 | Referral & affiliate records | `.vcn-data/affiliates.json` (file) + `users.referral*` | PII/Financial | File store → `affiliates`/`affiliate_clicks`/`affiliate_referrals` (migration 0003). Referral emails stay MASKED. |
| 10 | Operational configuration & site statistics | config/stats tables | Low/Med | 1:1. |
| 11 | Proprietary regulatory datasets, document templates, application logic | source control + dataset files | IP | Already durable in the repo; no DB migration — verify presence via `verifyDataset`. |

### 2. Non-database / ephemeral data to capture before cutover
- **Render local filesystem:** `.vcn-data/affiliates.json` (affiliate store) is the only operational
  file-persisted data; it is EPHEMERAL on Render and must be exported before any restart/suspension and
  migrated into migration 0003 tables. (In the modernization branch it is gitignored and test-isolated.)
- **Browser-only drafts:** claim-builder drafts in `localStorage` and the session SSN in
  `sessionStorage` are intentionally client-side and are NOT server records; they are out of scope for
  server migration (users re-open drafts on their own devices). Document this so no one expects them in
  the DB export.

### 3. Authentication identities & password migration
- **Preferred:** migrate Supabase-compatible password hashes directly, preserving each `user.id`, so
  users keep their credentials. Feasible only if InsForge exposes the password hash in a format Supabase
  Auth accepts (e.g. bcrypt). **This must be confirmed with InsForge before relying on it.**
- **Fallback (if hashes are not portable):** provision each user in Supabase Auth with the same `id`
  and email but WITHOUT a usable password, then run a one-time **secure password-reset migration**: email
  every active user a time-limited reset link on first post-cutover login; block legacy login. No
  plaintext passwords are ever handled. Affiliate-portal passwords (scrypt, in the affiliate store) are
  migrated as-is into migration 0003 (hash + salt preserved) and continue to verify unchanged.
- Preserve ALL `user.id`s and relationships so FKs (claims, documents, entitlements, Stripe) remain valid.

### 4. Backup, export, verification & restore procedures (run before any transfer)
1. **Encrypted database backup:** `pg_dump` the InsForge/production DB; encrypt at rest
   (`age`/`gpg` or provider-managed envelope encryption); store off-Render with restricted access.
2. **Secure file export:** export Evidence Vault/private storage objects to an encrypted archive;
   record a **sha-256 checksum per object** in a manifest.
3. **Record-count reconciliation:** capture per-table row counts and per-bucket object counts BEFORE
   and AFTER; they must match (the rehearsal engine produces a redacted reconciliation report).
4. **Checksum verification:** re-hash each migrated object at the destination and compare to the source
   manifest (the rehearsal engine's storage-object parity check does this).
5. **Restore drill:** restore the encrypted backup into a disposable database and confirm integrity
   BEFORE trusting the backup for cutover.
6. **Redaction:** all reports/logs use counts, ids and checksums only — never record contents or PII.

---

## Part 4 — Production migration rehearsal (utility delivered)

`server/migration/rehearsal.ts` is a provider-neutral engine rehearsed entirely on **synthetic
fixtures** (`npm run test:rehearsal`, 10 checks). Capabilities, each tested offline:
- Dry-run (no writes) · explicit source & destination validation · duplicate prevention (skip by id) ·
  foreign-key verification (parents must exist first) · storage-object sha-256 parity · incremental
  migration (cursor) · resume-after-failure (checkpoint of completed ids) · redacted reconciliation
  report · **safe rollback** that removes only ids this run created and **protects records created after
  cutover**.
- Real `SourceStore`(InsForge)/`DestStore`(Supabase) adapters are future work; the engine and its
  safety properties are validated now against fakes so the cutover logic is proven before it touches
  real data. **Rehearse only with synthetic data and disposable environments.**

---

## Part 5 — InsForge dependency removal (Supabase-only path)

### Inventory (as of this branch)
- **SDK dependency:** `@insforge/sdk@^1.1.5` (one package.json dependency).
- **Direct SDK import:** exactly ONE module — `server/insforge.ts` (the wrapper). Everything else
  imports the wrapper, not the SDK.
- **Modules depending on the wrapper:** `insforge-storage-service.ts`, `insforge-storage.ts`,
  `insforge-auth.ts`, `ai/providers/insforge.ts`, and provider selectors `storage-provider.ts` +
  `ai/index.ts`; plus dynamic imports in `index.ts`, `routes.ts`, `ai-service.ts`.
- **Config variables:** `BACKEND_PROVIDER` (gate), `INSFORGE_BASE_URL`, `INSFORGE_API_BASE_URL`,
  `INSFORGE_ANON_KEY`, `INSFORGE_API_KEY`.
- **Legacy integrations:** InsForge Auth, InsForge storage, InsForge AI provider, InsForge Data API.

### Security impact (from `npm audit`)
All **4 HIGH production** vulnerabilities come from the InsForge SDK chain
(`@insforge/sdk` → `@insforge/shared-schemas` → `zod@0.7.0`, plus `zod-validation-error`). Our direct
`zod` is `3.25.76` (patched). **Removing `@insforge/sdk` clears every HIGH production finding.**

### Supabase-only deployment path (prepared, staged for a later milestone)
1. Gate every InsForge provider construction behind `BACKEND_PROVIDER` using **dynamic import**, so that
   when `BACKEND_PROVIDER=supabase` the `@insforge/sdk` module is never loaded at runtime. Concretely:
   make `storage-provider.ts` and `ai/index.ts` import the InsForge provider via `await import(...)` only
   on the InsForge branch, and move `routes.ts`'s `isInsforgeAnonKeyConfigured` static import to a
   dynamic one. (The SDK is already isolated to one wrapper, so this is a bounded change.)
2. Build a **Supabase-only bundle** that externalizes/omits `@insforge/*` (e.g. an esbuild `external`/
   alias for the InsForge-only entry) and runs with `BACKEND_PROVIDER=supabase`.
3. Once staging verification passes on the Supabase-only bundle, `npm uninstall @insforge/sdk` to drop
   the vulnerable packages from the production dependency tree.
4. **Preserve rollback:** keep the current production branch (InsForge, commit `dd65bbc`) and the
   InsForge account/resources intact; the Supabase-only path ships as a separate deployment so the
   legacy path remains a one-step rollback. **Do not delete the InsForge account or resources.**

### Release blockers (dependencies)
- HIGH (prod): entire InsForge SDK chain — resolved only by step 3 above (InsForge removal).
- MODERATE (dev-only): `esbuild`/`@esbuild-kit/*`/`drizzle-kit` — build/migration tooling; the only fix
  is a breaking `drizzle-kit` major downgrade; deferred.
- Applied safely earlier: `qs` → 6.17.2 (override).

---

## Restrictions honored
No production deployment/merge; no real customer-data transfer; no migration execution; no Render
resumption; no paid-resource activation; no external AI calls; no live payments; no real veteran
records; no deletion of InsForge resources; no destructive operations. No HIPAA/production-readiness is
claimed from automated tests.
