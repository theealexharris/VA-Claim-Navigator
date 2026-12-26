# VA Claim Navigator — Owner-Run Staging Verification Runbook (M7 Part 6)

**Platform:** Windows PowerShell on the owner's machine
(`C:\Users\Alex Harris\VA-Claim-Navigator-staging-local`).
**Each step is ONE executable block. Run them in order; do not continue past a failing step.**
Synthetic records and mocked integrations only. **Do not perform these operations until you authorize
staging verification** — this document is the plan.

> ## ⚠️ MANDATORY INFRASTRUCTURE PRESERVATION DIRECTIVE (owner, 2026-12-26)
> **InsForge stays fully operational throughout staging verification.** Do NOT remove, uninstall,
> disable, decommission, or delete InsForge or any InsForge dependency, SDK, database, auth service,
> storage resource, credential, integration, or production configuration. Maintain **dual-backend
> compatibility** (InsForge + Supabase). This runbook uses **synthetic data only** and touches staging
> only. InsForge may be retired only after the owner (1) authorizes the paid Supabase upgrade, (2) has
> verified production backups, (3) has migrated all production data/auth/documents/business records,
> (4) passes functional + security + reconciliation tests, (5) verifies cutover AND rollback, and
> (6) SEPARATELY authorizes InsForge retirement. Do not activate paid services or modify production here.

> Conventions: PowerShell sets a session variable with `$env:NAME = "value"` (NOT `NAME=value npm ...`,
> which is Unix-only). Secrets are referenced by NAME; never type real secret values into the console or
> echo them. `BACKEND_PROVIDER` stays `supabase` for staging. Project ref: `rtjzjlpbrvzfnnhbqyej`.

---

### Step 1 — Refresh the development checkout (fast-forward only)
```powershell
cd "C:\Users\Alex Harris\VA-Claim-Navigator-staging-local"
git fetch origin
git checkout claude/vcn-modernization-1797979802
git pull --ff-only origin claude/vcn-modernization-1797979802
```

### Step 2 — Verify the branch and approved commit
```powershell
git rev-parse --abbrev-ref HEAD      # expect: claude/vcn-modernization-1797979802
git log -1 --oneline                 # expect: the M7 checkpoint commit you approved
```

### Step 3 — Restore the Supabase staging project if paused
```powershell
# In a browser: open the Supabase dashboard for project rtjzjlpbrvzfnnhbqyej and click Resume if paused.
# Then confirm the API host answers (no secrets printed):
curl.exe -s -o NUL -w "%{http_code}`n" "https://rtjzjlpbrvzfnnhbqyej.supabase.co/auth/v1/health"
```

### Step 4 — Verify credentials securely (names only, never values)
```powershell
# Load your staging secrets into the session WITHOUT printing them (use your own secret source):
#   $env:DATABASE_URL = (read from your password manager)
#   $env:SUPABASE_URL = "https://rtjzjlpbrvzfnnhbqyej.supabase.co"
#   $env:SUPABASE_SECRET_KEY = (read from your password manager)
#   $env:STAGING_SUPABASE_PROJECT_REF = "rtjzjlpbrvzfnnhbqyej"
#   $env:BACKEND_PROVIDER = "supabase"
# Confirm presence by NAME only (prints names, never values):
Get-ChildItem Env: | Where-Object { $_.Name -match 'SUPABASE|DATABASE|STAGING|BACKEND' } | Select-Object -ExpandProperty Name
npm run test:guards     # staging-identity guard validates the configured target
```

### Step 5 — Create ENCRYPTED backups (database, auth records, private storage)
```powershell
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$backupDir = "C:\Users\Alex Harris\vcn-staging-backups\$stamp"; New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
# 5a. Database dump (session pooler, port 5432). Enter the DB password when prompted.
pg_dump "$env:DATABASE_URL" -Fc -f "$backupDir\staging-db.dump"
# 5b. Auth records are part of the DB dump (Supabase auth schema). For a separate auth export, use the dashboard's user export.
# 5c. Private storage objects (synthetic): download the bucket into "$backupDir\storage", then encrypt everything with 7-Zip + a strong passphrase.
& "C:\Program Files\7-Zip\7z.exe" a -p -mhe=on "$backupDir\staging-backup.7z" "$backupDir\staging-db.dump" "$backupDir\storage"
Write-Host "Encrypted backup at $backupDir\staging-backup.7z"
```

### Step 6 — Verify the backup + restore capability (disposable DB)
```powershell
# Restore into a throwaway local database to prove the backup is good (requires a local Postgres).
createdb vcn_restore_test
pg_restore --no-owner --dbname "postgresql://postgres:postgres@localhost:5432/vcn_restore_test" "$backupDir\staging-db.dump"
# Optionally point the migration-guards regression at it:
$env:PGTEST_URL = "postgresql://postgres:postgres@localhost:5432/vcn_restore_test"
npm run test:migration-guards
dropdb vcn_restore_test; Remove-Item Env:\PGTEST_URL
```

### Step 7 — Apply approved additive migrations (ONLY after explicit authorization)
```powershell
# Dry-run first (no DB writes):
npm run migrate:dry
# Apply to STAGING only, with all guards. Provide the staging DB URL/password via your secret source.
$env:MIGRATION_CONFIRM = "APPLY_STAGING"
npx tsx server/migrations/runMigrations.ts --apply
Remove-Item Env:\MIGRATION_CONFIRM
# Rollback (only to undo a failed staging apply, before real data is present):
#   npx tsx server/migrations/runMigrations.ts --rollback  (with the same guards set)
```

### Step 8 — Enable durable persistence in staging
```powershell
# With BACKEND_PROVIDER=supabase and the migrations applied, the webhook ledger and affiliate service
# select the DURABLE Supabase path automatically and refuse to fall back to memory/file. Confirm config:
"$env:BACKEND_PROVIDER"   # expect: supabase
```

### Step 9 — Resume and manually deploy the protected Render staging service
```powershell
# In a browser: open the Render dashboard, resume "va-claim-navigator-staging", and trigger a MANUAL
# deploy of the approved commit. Keep the staging access lock in place. Then confirm it answers:
curl.exe -s -o NUL -w "%{http_code}`n" "https://va-claim-navigator-staging.onrender.com/api/health"
```

### Step 10 — Confirm integrations disabled + AI in mock mode
```powershell
# Expect analytics/CRM/email OFF and AI mock. Verify the staging env has no live-integration flags set:
Get-ChildItem Env: | Where-Object { $_.Name -match 'GHL_ENABLED|SMTP|ANALYTICS|AI_PROVIDER' } | Format-Table Name,Value
# AI_PROVIDER should be "mock" (or unset -> mock). GHL_ENABLED should be unset/false. SMTP unset.
```

### Step 11 — Execute the full offline + live verification suites
```powershell
# Offline (no external calls):
npm run test:guards; npm run test:rls; npm run test:atomic; npm run test:providers; npm run test:perms
npm run test:analytics; npm run test:mapping; npm run test:adapter; npm run test:ai; npm run test:ai-content
npm run test:docengine; npm run test:stripe; npm run test:ghl; npm run test:email
npm run test:affiliate-repo; npm run test:affiliate-service; npm run test:ledger
npm run test:migration-guards; npm run test:rehearsal; npm run test:phase2
npx tsx server/regulatory/verifyDataset.ts
npm run build
# Live (synthetic accounts only, against the resumed staging URL):
$env:BASE_URL = "https://va-claim-navigator-staging.onrender.com"
$env:REQUIRE_LIVE_VERIFICATION = "true"
npm run test:crud        # guarded: refuses any non-staging target
npm run test:isolation
npm run test:docs
Remove-Item Env:\REQUIRE_LIVE_VERIFICATION
```

### Step 12 — Verify browser-based customer workflows (synthetic)
```powershell
# In a browser against the staging URL, with a synthetic account:
#   - upload a synthetic record -> analysis returns a status (never failed-OCR-as-complete); citations check
#   - generate a document (DOCX/PDF) -> valid file + correct Master Evidence Index
#   - confirm cross-user download is denied (user B cannot fetch user A's object)
Write-Host "Record browser workflow pass/fail in your notes."
```

### Step 13 — Verify affiliate accounts, payment events, entitlements survive a restart
```powershell
# Note current counts, restart the Render service, then re-check.
psql "$env:DATABASE_URL" -c "select (select count(*) from affiliates) as affiliates, (select count(*) from affiliate_referrals) as referrals, (select count(*) from stripe_webhook_events) as webhook_events;"
# ... restart va-claim-navigator-staging in Render ...
psql "$env:DATABASE_URL" -c "select (select count(*) from affiliates) as affiliates, (select count(*) from affiliate_referrals) as referrals, (select count(*) from stripe_webhook_events) as webhook_events;"
# Counts must match; replaying a synthetic webhook event must NOT double-grant (ledger idempotency).
```

### Step 14 — Record failures, corrections, and outstanding blockers
```powershell
Add-Content "C:\Users\Alex Harris\vcn-staging-backups\$stamp\verification-notes.md" "Staging verification $stamp: <pass/fail per step, corrections, blockers>"
```

**Outstanding production blockers to carry forward:** (a) InsForge SDK `zod@0.7.0` HIGH — resolved by the
Supabase-only path / InsForge removal; (b) real `SourceStore`/`DestStore` adapters for the migration
engine; (c) shared cross-instance AI usage accounting is still per-process. **Do not claim
HIPAA/production-security readiness from automated tests alone.**
