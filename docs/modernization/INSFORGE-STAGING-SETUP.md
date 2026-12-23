# VA Claim Navigator — Isolated Insforge Staging Setup & Secure Credential Handling

> Establishes a staging backend that **never touches production data**. Synthetic test data only.
> **No credential is ever pasted into chat or committed to git.**

## 1. Create an isolated staging Insforge environment
1. In the Insforge dashboard, create a **separate project/environment** named e.g. `vcn-staging`
   (do not reuse the production project).
2. Provision its **own database** — do **not** connect to, clone, or import the production database or any
   table containing real customer information.
3. Create staging credentials: project URL / API base, anon key, and (if used) a direct `DATABASE_URL`.
4. Confirm your Insforge plan permits a second project; if a paid tier is required, **request owner
   approval first** (no paid resource without approval).

## 2. Seed synthetic test data only
- Use fabricated veterans/accounts (e.g., "Veteran AI Test," synthetic SSNs like `XXX-XX-4569`, fictitious
  service dates). Existing synthetic fixtures:
  `docs/modernization/templates/synthetic-fixture.json`,
  `server/regulatory/data/38cfr-part4.json` (public regulatory text).
- Never load production exports or real PII into staging.

## 3. Secure credential configuration (no secrets in chat or repo)
- Set every secret **only** in the hosting platform's secret store:
  - **Render:** Service → **Environment** → add each key/value (encrypted at rest). Or use an **Environment
    Group** / Secret File.
- The repository already ignores secrets (`.env`, `.env.*` in `.gitignore`); keep it that way. Do **not**
  commit `.env`.
- For local staging work, use a local `.env` that is **git-ignored**; never share its contents here.
- If you want me to proceed with provisioning, **you** enter the secret values directly in the hosting
  dashboard — I will reference them only by variable **name**.

## 4. Credentials/decisions needed from the owner
To stand up the full-application staging, I need you to:
1. **Approve the platform** (recommended: Render Free = $0; or authorize Starter $7/mo).
2. **Create the staging Insforge project** and set its credentials in the hosting secret store
   (`INSFORGE_*`, and `DATABASE_URL` if used) — values entered by you, not shared here.
3. Set `SESSION_SECRET`, `PUBLIC_APP_URL`, `REGULATORY_ADMIN_EMAILS` (your email), and (optional) `SMTP_*`.
4. Confirm **Stripe stays in test-mode or disabled** for staging (no live keys).
5. Confirm **GoHighLevel remains unset/inactive**.

## 5. What stays protected
- Production database, production Insforge project, and real customer data are **never** connected.
- Pricing/Stripe/billing/checkout configs are **not modified**.
- GoHighLevel is **not activated**.
- `main`/production remain untouched; staging is a separate, disposable environment.

## 6. Verification after provisioning
Run the smoke tests in `STAGING-HOSTING-RECOMMENDATION.md` and the end-to-end checklist in
`E2E-TEST-PLAN-AND-RESULTS.md`, using synthetic accounts only.
