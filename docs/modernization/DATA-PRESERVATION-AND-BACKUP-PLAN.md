# VA Claim Navigator — Data Preservation & Backup Plan (Insforge)

**Goal:** a secure, reversible backup of the production backend before any migration. **No production data is
deleted, overwritten, or altered.** **No sensitive customer data is exported to public repos or unsecured
environments.** All actions below are performed by the owner in secured environments; I do not have access
to production data.

## 1. What to back up (from the audit)
- **Database tables (12):** users, service_history, medical_conditions, claims, appeals, lay_statements,
  buddy_statements, documents, consultations, referrals, uploads, site_stats.
- **Auth/customer accounts:** user identities, emails, verification status (passwords are hashed — see §5).
- **File storage:** the `uploads` bucket (veteran-uploaded documents).
- **Not in Insforge (already safe in git):** 38 C.F.R. Part 4 dataset, templates, compliance docs, code.

## 2. The reported 0.40 GB — how to identify its contents (owner, in Insforge dashboard)
0.40 GB is small and almost certainly dominated by the **`uploads` storage bucket** (document files); the 12
tables are tiny by comparison. To confirm and triage:
1. Insforge dashboard → **Storage** → `uploads` bucket → review object count, total size, and **last-modified
   dates**.
2. Insforge dashboard → **Database** → row counts per table (esp. `documents`, `uploads`).
3. **Temp-document retention check:** the app auto-cleans temporary uploads older than **2 hours**
   (`server/index.ts` `cleanupTempUploads`, `TEMP_UPLOAD_DIR`). In the bucket, flag any **temporary** objects
   older than that window as candidates that *should* already be gone — **report them, do not delete** (we do
   not alter production data). Permanent, user-saved documents are retained per the Data Retention & Deletion
   Policy draft.
4. Cross-check bucket objects against `documents`/`uploads` table rows to spot **orphans** (files with no
   owning row) — again, report only.

## 3. Secure backup procedure (owner, in a secured environment)
- **Database:** export each table to encrypted files. If a direct `DATABASE_URL` (Postgres) is available for
  the Insforge project, `pg_dump` to an **encrypted** archive. Otherwise use the Insforge dashboard's export,
  or the SDK with the service key, writing to encrypted local storage.
- **Storage:** download the `uploads` bucket to an **encrypted** volume (e.g., `gpg`/`age`-encrypted archive,
  or an encrypted private cloud bucket you control).
- **Auth:** export the user list (ids, emails, created/verified timestamps, hashed passwords if the platform
  exposes them). Treat as highly sensitive.

## 4. Where backups may live (and may NOT)
- **Allowed:** an access-controlled, encrypted store you own (private, non-public): encrypted disk, a private
  cloud bucket with restricted IAM, or a password manager/secret vault for credentials.
- **Never:** a public or shared git repository, a public bucket, a shared/unsecured dev environment, chat, or
  any location without encryption and access control.
- Keep at least **two copies** (3-2-1 principle) and verify restores on a **synthetic** dataset.

## 5. Passwords & auth specifics
- If Insforge stores password hashes you can export, a target platform may import them **only** if the hash
  algorithm is compatible (e.g., bcrypt). If not, plan a **secure password-reset flow** at cutover (users set
  a new password via verified email) rather than transmitting or reusing plaintext.
- Never place auth secrets, service keys, or password data in the repo or chat. Store in the hosting secret
  store / a vault.

## 6. Retention & privacy during backup
- Minimize: back up what is needed to migrate and to meet legal retention; avoid copying data you intend to
  purge anyway (e.g., genuinely orphaned temp files — but confirm first, and do not delete production data
  without authorization).
- Maintain the same confidentiality controls as production; encrypted at rest and in transit.
- Record a simple inventory (table row counts, bucket object count/size, backup location, checksum, date).

## 7. Guardrails
- Do **not** delete, overwrite, or alter production data.
- Do **not** export sensitive customer data to public repos or unsecured environments.
- Do **not** begin production data migration without owner authorization (this plan is backup + readiness).
- Staging/testing uses **synthetic records only** — never production customer data.

## 8. Readiness checkpoint before migration
- [ ] Encrypted DB export verified (restores into a synthetic/test Postgres).
- [ ] Encrypted `uploads` bucket copy verified.
- [ ] Auth/user export secured; password-reset-at-cutover plan decided.
- [ ] Temp/orphaned-object report reviewed (no deletions).
- [ ] Backups stored in an owner-controlled, encrypted, non-public location (≥2 copies).
