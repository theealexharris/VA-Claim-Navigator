# VA Claim Navigator — Staging Initialization Runbook (Owner, Windows)

A reusable, step-by-step guide to initialize the **isolated Supabase staging** environment from a Windows
machine. Everything here targets **staging only**. It does **not** touch production, merge to `main`, deploy,
access production data, activate external integrations, or incur costs.

- Dev branch: `claude/vcn-modernization-1797979802`
- Backend: `BACKEND_PROVIDER=supabase` (fail-closed; never falls back to Insforge)
- Guard: migration/seed/isolation scripts refuse to run unless `MIGRATION_ENV=staging` +
  `ALLOW_STAGING_MIGRATION=true` + a non-production `DATABASE_URL`.

> **Golden rule:** never paste a password or secret key as plain text into a command, a file, or chat. Use the
> PowerShell `Read-Host -AsSecureString` prompts in Step 3. Clear them in Step 9.

---

## 1. Verify local tooling (Git, Node.js, npm)
Open **PowerShell** and run each:
```powershell
git --version        # expect git version 2.x
node --version       # expect v20.x or v22.x (LTS)
npm --version        # expect 10.x
```
If any is missing: install **Git for Windows** (https://git-scm.com/download/win) and **Node.js LTS**
(https://nodejs.org/en/download) using the official installers, then reopen PowerShell and re-check.

Confirm you can reach the repository (you authenticate with your own GitHub account; this does **not** expose
the project to anyone):
```powershell
git ls-remote https://github.com/theealexharris/VA-Claim-Navigator.git `
  "refs/heads/claude/cool-goodall-uzypb0" 2>$null
```
A single matching line = you have access. No output = sign in to GitHub in your browser first, or use GitHub
Desktop, then retry.

> This runbook's dev branch is `claude/vcn-modernization-1797979802`. If your session shows a different
> development branch, substitute that exact name everywhere below.

## 2. Safely obtain the latest development branch
Your checkout is `C:\Users\Alex Harris\VA-Claim-Navigator-staging-local`. The path contains a space,
so **always quote it** in PowerShell (`Set-Location "C:\Users\Alex Harris\VA-Claim-Navigator-staging-local"`).

Refresh your existing checkout (recommended — you already have it):
```powershell
Set-Location "C:\Users\Alex Harris\VA-Claim-Navigator-staging-local"
git fetch origin claude/vcn-modernization-1797979802
git checkout claude/vcn-modernization-1797979802
git reset --hard origin/claude/vcn-modernization-1797979802   # discards local edits ONLY in this checkout
git log -1 --oneline                                          # note the commit you're initializing from
npm install
```
If you ever need a fresh clone instead:
```powershell
Set-Location "C:\Users\Alex Harris"
git clone --branch claude/vcn-modernization-1797979802 --single-branch `
  https://github.com/theealexharris/VA-Claim-Navigator.git VA-Claim-Navigator-staging-local
Set-Location "C:\Users\Alex Harris\VA-Claim-Navigator-staging-local"
npm install
```
This checkout is isolated from production; nothing here can deploy or change `main`.

## 3. Enter credentials securely (no plaintext in history, files, or chat)
Gather these from the **Supabase Dashboard** (do not type the values into the terminal directly):
- **Project ref** and **region** — Project Settings → General / Database.
- **Session pooler** connection string (port **5432**) — Project Settings → Database → Connection string →
  "Session pooler". It looks like
  `postgresql://postgres.<REF>:[YOUR-PASSWORD]@aws-0-<REGION>.pooler.supabase.com:5432/postgres`.
- **Secret key** (`sb_secret_…`, the newly rotated one) — Connect → Build APIs.
- **Project URL** (`https://<REF>.supabase.co`) — Connect → Build APIs.

Enter secrets through secure prompts so they never appear in command history or scripts:
```powershell
# Database password (entered hidden):
$dbPwSecure  = Read-Host "Supabase DB password" -AsSecureString
$dbPw        = [System.Net.NetworkCredential]::new("", $dbPwSecure).Password

# Supabase secret key (entered hidden):
$secretSecure = Read-Host "Supabase SECRET key (sb_secret_...)" -AsSecureString
$env:SUPABASE_SECRET_KEY = [System.Net.NetworkCredential]::new("", $secretSecure).Password

# Supabase publishable key — REQUIRED for the live isolation/doc tests (sign-in runs on a
# non-shared publishable-key client, never the admin client). Safe-ish but treat as a credential:
$env:SUPABASE_PUBLISHABLE_KEY = Read-Host "Supabase PUBLISHABLE key (sb_publishable_...)"

# Synthetic-account password you choose for all test users (entered hidden, >=10 chars):
$seedSecure  = Read-Host "Synthetic seed password (>=10 chars)" -AsSecureString
$env:SEED_USER_PASSWORD = [System.Net.NetworkCredential]::new("", $seedSecure).Password

# Non-secret identifiers (safe to type):
$projectRef = Read-Host "Supabase project ref (e.g. abcdxyz)"
$region     = Read-Host "Supabase region (e.g. us-east-2)"
$env:SUPABASE_URL = "https://$projectRef.supabase.co"

# Build the session-pooler DATABASE_URL in memory (password interpolated, never typed inline):
$env:DATABASE_URL = "postgresql://postgres.$projectRef`:$dbPw@aws-0-$region.pooler.supabase.com:5432/postgres"

# Fail-closed guard opt-ins (STAGING_DB_HOST_ALLOWLIST and STAGING_SUPABASE_PROJECT_REF are REQUIRED):
$env:MIGRATION_ENV = "staging"
$env:ALLOW_STAGING_MIGRATION = "true"
$env:STAGING_DB_HOST_ALLOWLIST = $projectRef      # pins the DB host to YOUR staging project
$env:STAGING_SUPABASE_PROJECT_REF = $projectRef   # positive identity: must match the DB URL
```
The guard now **requires** both and positively verifies each **parsed** connection component (not a
substring match): username `postgres.<ref>`, host `*.pooler.supabase.com`, database `postgres`, and port
— **migration requires the session pooler port 5432**. It also validates that `SUPABASE_URL` matches
`<ref>.supabase.co` before seed/isolation operations, and runs a **read-only preflight** (connection +
TLS + public-table snapshot) before any write.
These live only in the current PowerShell session's memory. Do not write them to a file. Step 9 clears them.

## 4. MANDATORY — verify the Supabase staging project identity (required, not optional)
**Do not run any migration, policy, bucket, or seed step until this passes.** This positively confirms you are
pointed at the intended **staging** project and not production.

1. Confirm the ref you entered matches the staging project shown in the Supabase Dashboard URL
   (`https://supabase.com/dashboard/project/<REF>`). They must be identical.
2. Confirm the guard inputs and host, and that no production markers are present:
```powershell
# Show the host/ref the tools will actually use (password is NOT printed):
"DATABASE host  : " + ($env:DATABASE_URL -replace '^.*@','' )
"Project ref    : $projectRef"
"SUPABASE_URL   : $env:SUPABASE_URL"
# Assert the ref appears in both and no obvious prod token is present:
if ($env:DATABASE_URL -match 'prod|production|live' ) { Write-Error "ABORT: production marker in DATABASE_URL" }
if ($env:DATABASE_URL -notmatch [regex]::Escape($projectRef)) { Write-Error "ABORT: DATABASE_URL does not contain the staging ref" }
if ($env:SUPABASE_URL  -notmatch [regex]::Escape($projectRef)) { Write-Error "ABORT: SUPABASE_URL does not match the staging ref" }
```
3. Live identity probe — query the project and confirm it is **empty of app tables** (a freshly created
   staging project has no `public.users` yet). This is run by the guarded migrate step, which also calls
   `assertStagingTarget()` and will **refuse** a production-looking target. If any assertion above errors,
   STOP and recheck your inputs.

Only when all three pass, continue.

## 5. Run migration, RLS policies, storage bucket, and synthetic seed
All commands run from `C:\Users\Alex Harris\VA-Claim-Navigator-staging-local` with the Step 3 variables still set.

**5a. Schema migration (guarded):**
```powershell
npm run staging:migrate
```
Expected: the baseline migration applies the 11 tables. The guard aborts if Step 3's opt-ins are missing or a
production marker is detected.

**5b. RLS security policies — applied automatically.** `npm run staging:migrate` now runs
`migrations\supabase\rls-policies.sql` **in the same step**, as one atomic transaction, so tables are
never left unprotected. (Policies confine each user to their own rows; `referrals` is scoped by
`referrer_id`; child tables additionally require the referenced `claim_id` to belong to the same user;
`users` has **column-level** locks so ordinary users cannot change role/subscription/payment/entitlement
fields; `site_stats` is service-role only.) **Verify** in Dashboard → Authentication → Policies that policies
are listed on all app tables. To re-apply manually if ever needed:
`psql "<staging session-pooler 5432>" -f migrations\supabase\rls-policies.sql`.

**5c. Private uploads bucket.** Supabase **Dashboard → Storage → New bucket** → name exactly **`uploads`** →
leave **Public unchecked** (private). No extra storage policy is required because the server accesses it with
the secret key (service role); keeping it private is the control.

**5d. Synthetic seed (guarded; synthetic data only):**
```powershell
npm run staging:seed
```
Expected: two synthetic Supabase Auth users + matching app rows are created. No real/production data.

**5e. Data API permission repair (REQUIRED for existing projects migrated before this fix).**
Supabase exposes `public` tables through PostgREST using the `service_role` and `authenticated`
roles, which must hold table-level GRANTs in addition to RLS. Tables created by our migration (via
the pooler user) do not get these automatically, so API queries fail with **`permission denied for
table ...`** (including admin/`service_role` reads). The clean-install `rls-policies.sql` now includes
the grants; for a database migrated **before** this fix, apply the guarded, idempotent, transactional
repair (it does **not** reset data, reseed, or disable RLS). With the Step 3 variables still set
(incl. `SUPABASE_URL`, `STAGING_SUPABASE_PROJECT_REF`, session-pooler `DATABASE_URL` on **5432**):
```powershell
Set-Location "C:\Users\Alex Harris\VA-Claim-Navigator-staging-local"
npm run staging:repair-perms
```
It runs the fail-closed staging guard + read-only preflight, prints privilege diagnostics **before**
and **after**, and applies the grants in one transaction. Re-runnable safely. (Manual alternative:
`psql "<staging session-pooler 5432>" -f migrations\supabase\staging-permission-repair.sql`.)
Least-privilege: `service_role` gets full admin; `authenticated` gets only what the app needs (SELECT
on `users`; SELECT+DELETE on `referrals`; CRUD on the user-owned/claim-child tables); `anon`/`PUBLIC`
get nothing; `site_stats` stays service-role only; all column restrictions are preserved.

## 6. Retrieve synthetic test-account credentials securely
The synthetic logins are:
- `synthetic.tester1@example.test`
- `synthetic.tester2@example.test`

The password is the **`SEED_USER_PASSWORD`** you entered in Step 3 (same for both). It is **not** stored in the
repo or printed anywhere. If you forget it, reset it per account in **Dashboard → Authentication → Users →
(user) → Reset password**, or re-run `npm run staging:seed` with a new `SEED_USER_PASSWORD` (existing auth
users are skipped; reset via the dashboard to change an existing one). Keep the password in your own password
manager, not in a file in the repo.

## 7. Post-migration verification & owner-only staging deployment
**7a. Verify schema + seed (read-only):** in Dashboard → Table Editor, confirm the 11 tables exist and
`users` has the two synthetic rows.

**7b. Confirm the remaining Render env vars are set** on the staging web service (you are completing these):
`BACKEND_PROVIDER=supabase`, `SUPABASE_URL`, `SUPABASE_SECRET_KEY` (the rotated value),
`SUPABASE_PUBLISHABLE_KEY` (**required** — used by the non-shared auth client for sign-in/verify/refresh so
customer sessions never contaminate the privileged admin client), `SUPABASE_JWKS_URL`,
`VITE_DISABLE_ANALYTICS=true` (build env — disables GA/Meta tracking in staging),
`DATABASE_URL` (transaction pooler **6543** for runtime), `SESSION_SECRET`, `REGULATORY_ADMIN_EMAILS`,
`STAGING_LOCK_USER`, `STAGING_LOCK_PASSWORD`, `PUBLIC_REGISTRATION=closed` (or `allowlist` +
`REGISTRATION_ALLOWLIST`). Leave all `STRIPE_*` and `GHL_*` unset.

**7b-TLS. Trust the Supabase root CA in Render via a Secret File (do NOT disable certificate validation).**
The runtime verifies the database TLS certificate (`rejectUnauthorized: true`). On Render, provide the same
Supabase root CA you used locally with `NODE_EXTRA_CA_CERTS` — as a **Secret File**, never by weakening TLS:
1. Download the CA from the Supabase Dashboard → **Project Settings → Database → SSL Configuration →
   "Download certificate"** (the `prod-ca-2021.crt` / root CA, PEM text beginning `-----BEGIN CERTIFICATE-----`).
2. In Render → your staging service → **Environment → Secret Files → Add Secret File**:
   - **Filename:** `supabase-ca.crt`  (Render mounts it at `/etc/secrets/supabase-ca.crt`)
   - **Contents:** paste the full PEM certificate text.
3. In Render → **Environment → Environment Variables**, add:
   `NODE_EXTRA_CA_CERTS=/etc/secrets/supabase-ca.crt`
4. Save; Render redeploys. Node now trusts the Supabase CA for the verified TLS connection. **Never** set
   `NODE_TLS_REJECT_UNAUTHORIZED=0` or `rejectUnauthorized: false` — certificate validation stays ON.

**7c. Deploy** the staging service (your action, when ready). Health Check Path = `/healthz`.

**7d. Smoke test after deploy.** The owner-only gate now covers the **entire** site including `/api` and
`/objects` (only `/healthz` is open). Browsers get in with Basic (which sets a `vcn_staging` cookie used
by subsequent calls); non-browser clients present the access token via the `X-Staging-Access` header.
Derive the access token from your lock password:
```powershell
$base  = "https://<your-staging-service>.onrender.com"
# Access token = HMAC-SHA256(STAGING_LOCK_PASSWORD, "vcn-staging-access-v1"), hex:
$hmac  = [System.Security.Cryptography.HMACSHA256]::new([Text.Encoding]::UTF8.GetBytes($env:STAGING_LOCK_PASSWORD))
$token = -join ($hmac.ComputeHash([Text.Encoding]::UTF8.GetBytes("vcn-staging-access-v1")) | % { $_.ToString("x2") })

curl.exe -s -o NUL -w "healthz: %{http_code}`n" "$base/healthz"                       # expect 200 (open)
curl.exe -s -o NUL -w "home no-creds: %{http_code}`n" "$base/"                        # expect 401 (gated)
curl.exe -s -o NUL -u "$env:STAGING_LOCK_USER`:<password>" -w "home creds: %{http_code}`n" "$base/"   # expect 200
curl.exe -s -o NUL -w "public API no token: %{http_code}`n" "$base/api/auth/status"  # expect 401 (gated!)
curl.exe -s -o NUL -H "X-Staging-Access: $token" -w "public API w/token: %{http_code}`n" "$base/api/auth/status"  # expect 200
# registration blocked when PUBLIC_REGISTRATION=closed (needs the staging token to reach the policy):
curl.exe -s -o NUL -H "X-Staging-Access: $token" -w "register: %{http_code}`n" -X POST -H "Content-Type: application/json" `
  --data '{""email"":""x@example.test"",""password"":""abcdef""}' "$base/api/auth/register"            # expect 403
```
Keep `STAGING_LOCK_PASSWORD` secret — the access token is derived from it. `npm run test:docs` computes
this header automatically when `STAGING_LOCK_PASSWORD` is set in the session.

## 8. Customer document-access isolation tests (including the privileged storage client)
Run the guarded live isolation suite from `C:\Users\Alex Harris\VA-Claim-Navigator-staging-local` (Step 3 variables + `SEED_USER_PASSWORD` still set):
```powershell
npm run test:isolation
```
It verifies, against the real staging project (using the **real** Supabase Auth ids resolved at sign-in):
- **RLS data isolation (ordinary app path):** signed-in user1 reads only their own rows; user1 **cannot** read
  user2's `users` row; user2 **cannot** read user1's `medical_conditions`.
- **Privilege escalation blocked:** user1 cannot change its own `role`, `subscription_tier`, or
  `stripe_customer_id`; a referrer **cannot** self-set `reward_amount` or flip `status` to `rewarded`.
- **Cross-user claim relationship blocked:** user1 cannot attach a lay statement to user2's claim.
- **Storage namespacing + privileged-client caveat:** an uploaded object is namespaced under its owner; the
  **privileged admin (secret-key) client can see it (it bypasses RLS)** — which is exactly why ordinary routes
  use the user-scoped client, never the admin client; user2's namespace never contains user1's object; and the
  session-end deletion path removes the object.

Then run the **endpoint-level** document-isolation suite against the running staging server (exercises the
actual authenticated routes for upload, download, listing, deletion, and cross-user attempts — not just
namespacing). Set `BASE_URL` to your staging URL; the suite fails hard if any setup step fails (no false pass):
```powershell
$env:BASE_URL = "https://<your-staging>.onrender.com"   # or http://localhost:3000 with staging env
npm run test:docs
```
It verifies: owner can download their own object (200); another user **cannot** (403); unauthenticated
download of a namespaced object is denied (401); each user's `GET /api/documents` lists only their own
records; `DELETE /api/documents/:id` on another user's document returns 404; the owner can delete their own.

Also run the offline schema/policy validator and the guard/atomic tests:
```powershell
npm run test:rls        # validates rls-policies.sql against the live schema (incl. referral column locks)
npm run test:guards     # fail-closed, component-based identity guard
npm run test:atomic     # atomic schema+RLS transaction (failure-injection: RLS failure => full rollback)
npm run test:perms      # permission-repair extraction + grant-block shape (no stray SQL leaks)
```

Expected: `ALL PASS`. If any check fails, do **not** proceed to real use; re-apply the RLS policies
(re-run the atomic migration against a fresh DB) and re-run.

## 9. Clear temporary credentials after migration
Wipe the in-memory secrets from the PowerShell session as soon as the steps above are done:
```powershell
Remove-Item Env:DATABASE_URL, Env:SUPABASE_SECRET_KEY, Env:SEED_USER_PASSWORD, `
  Env:MIGRATION_ENV, Env:ALLOW_STAGING_MIGRATION, Env:STAGING_DB_HOST_ALLOWLIST, Env:SUPABASE_URL -ErrorAction SilentlyContinue
$dbPw = $null; $dbPwSecure = $null; $secretSecure = $null; $seedSecure = $null
Clear-History                         # clears this session's command history
# Optional: close the PowerShell window entirely.
```
Confirm nothing lingers in files: the repo contains **no** `.env`; never create one with real values. Secrets
live only in the Render secret store and the Supabase dashboard.

## 10. Rollback & troubleshooting
**Rollback (staging only — never production):**
- The staging database is disposable. To reset: in Supabase **Dashboard → Database**, drop the app tables (or
  use a fresh staging project) and re-run Step 5. No production system is affected.
- Code rollback: this work lives only on the dev branch; `main` (production) is untouched at all times. To
  abandon a change, check out the previous commit in your local `C:\Users\Alex Harris\VA-Claim-Navigator-staging-local` clone.

**Common issues:**
| Symptom | Cause / fix |
|---|---|
| `staging:migrate` aborts "Production migration is not permitted" | Step 3 opt-ins missing, or `DATABASE_URL` contains `prod/production/live`, or it doesn't match `STAGING_DB_HOST_ALLOWLIST`. Recheck Step 4. |
| `permission denied for table ...` on API/admin queries (`test:isolation` admin reference query fails) | Supabase Data API role grants are missing on the migrated tables. Run **Step 5e** (`npm run staging:repair-perms`). Idempotent; preserves data and RLS. |
| `password authentication failed` | Wrong DB password or wrong pooler host/region. Re-copy the Session-pooler string; re-enter the password in Step 3. |
| Migration hangs / cannot connect | Use the **pooler** host (`...pooler.supabase.com`), not `db.<ref>.supabase.co` (IPv6-only). Session pooler = 5432. |
| `test:isolation` cross-user check FAILS | RLS policies not applied — re-run Step 5b, confirm policies in Dashboard → Authentication → Policies, re-run. |
| Render `/healthz` 200 but app pages error | Schema/bucket not yet created — complete Step 5 (migrate + RLS + bucket + seed). |
| Home page returns 401 for you | Owner-only lock is active — use the `STAGING_LOCK_USER` / `STAGING_LOCK_PASSWORD` Basic-Auth credentials. |
| Registration returns 403 | Expected when `PUBLIC_REGISTRATION=closed`. Use `allowlist` + `REGISTRATION_ALLOWLIST` to permit specific synthetic emails. |
| Supabase secret key exposed again | Rotate it in Connect → Build APIs, update `SUPABASE_SECRET_KEY` in Render, and re-enter it in Step 3 for any re-run. |

---
**Isolation & restrictions preserved:** Supabase staging only; no production change; no merge to `main`; no
deploy performed by this runbook; no production data imported; Stripe/GoHighLevel/outbound email/external AI
remain inactive in staging; all IP, document engines, regulatory datasets, and templates are unchanged.
