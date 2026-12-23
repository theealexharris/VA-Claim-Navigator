# Insforge Organization — Multi-Project Preservation & Migration Strategy

**Projects in the Insforge org:** **VA Claim Navigator** (active — top priority), **SSI-DI Claim Navigator**,
**LBC Wealth and Development**. Insforge hosted service closes **2027-03-31**; each project needs a backup and
a migration path. No changes made; execution awaits owner authorization.

## Priority order & principle
1. **VA Claim Navigator (first):** the active production application — back up and migrate first (see
   `BACKEND-DEPENDENCY-AUDIT.md`, `DATA-PRESERVATION-AND-BACKUP-PLAN.md`, `BACKEND-MIGRATION-RECOMMENDATION.md`).
2. **SSI-DI Claim Navigator** and **LBC Wealth and Development:** same method, staggered after VCN.

## Per-project workflow (apply to each)
1. **Audit** the project's Insforge dependencies (DB tables, auth, storage buckets, AI gateway, env vars).
2. **Back up** securely (encrypted DB export + storage bucket copy + user export) to an owner-controlled,
   non-public, encrypted location — never a public repo or unsecured env.
3. **Choose a target** (self-host Insforge / Supabase / Render components) per project needs.
4. **Migrate** behind an adapter seam, test with **synthetic data**, then cut over before the deadline.

## Shared vs. isolated resources (confirm in the Insforge dashboard)
- If the three projects are **separate Insforge projects**, each has its own DB/auth/storage and migrates
  independently — cleanest.
- If they **share** any resource (org-level auth, a shared bucket), map that before migrating so one project's
  cutover doesn't disrupt another. Verify in the dashboard.

## Recommended approach for all three
- **Bridge now:** stand up a **self-hosted Insforge (Docker)** instance (Apache-2.0) and repoint each
  project's `INSFORGE_API_BASE_URL`/keys — near-zero code change, removes the 2027 deadline risk for all
  three quickly.
- **Durable target:** migrate each to **Supabase** (or keep self-hosted) on a staggered schedule, VCN first.
- **AI gateway:** replace with direct provider access in each app that uses it.

## What I can do next (on your go-ahead)
- Produce the same audit + backup + migration docs for **SSI-DI Claim Navigator** and **LBC Wealth and
  Development** once their repositories are attached to this session (ask me to add them).
- VCN is fully audited and staging-ready now.

## Guardrails
No production data migration, no paid resources, and no changes to any live site or payment/marketing config
without owner authorization. Backups never go to public repos or unsecured environments. Synthetic data only
in staging/testing.
