# VA Claim Navigator — End-to-End Test Plan & Results

**Two tiers:** (A) **verified now** via automated suites + code inspection on the dev branch; (B) **pending
live staging** — interactive flows that require the running full-application staging (hosting + staging
Insforge). Synthetic data only. No production systems touched.

## A. Verified now ✔

### Automated suites (all pass)
- Regulatory suite (`testRegulatory`), import (`testImport`), PDF parser (`testPdf`), dataset verification
  (`verifyDataset` — ALL PASS), document generation/export (`testPhase2`). `tsc` clean (1 pre-existing `pg`
  note). `vite build` succeeds.

### Accessibility (axe-core WCAG 2.2 AA) — 0 violations
- Homepage, Education, Software, Consulting, Legal — **all 0 violations** (`node scripts/a11y-scan.cjs`).

### Security / enforcement — code-verified
| # | Item | Evidence |
|---|---|---|
| 16 | Admin access controls | `regulatoryRoutes.ts` admin routes `requireInsforgeAuth()` + `isAdmin()`; **deny-by-default** 403 |
| 17 | Unauthorized API access prevention | Legacy data routes (service-history, medical-conditions, claims, lay/buddy-statements, documents, appeals, referrals) all gated by `requireInsforgeAuth()` |
| 19 | Restricted functionality enforcement (legacy + new) | Restricted internal model (`PRODUCTION_RESTRICTED = true`) is **imported by no route**; narrative + regulatory-admin routes auth-gated |
| 20 | Runtime data transmission / external AI | External AI lives only in `server/ai-service.ts` via the Insforge AI gateway (`anthropic/claude-sonnet-4.5` primary, `openai/gpt-4o-mini` fallback). **Regulatory citations are NOT AI-generated** (verified dataset). Disclosed in draft Privacy Policy + Automated Technology Disclosure. ⚖️ |

### Production start pre-flight (runtime-verified, local)
Booted the server exactly as Render will (`NODE_ENV=production`, `npm run start`) with staging-style
isolated creds (dummy Insforge key + unreachable base URL, no DATABASE_URL, no Stripe, no GHL):
- Server starts and listens; serves the built client (homepage **HTTP 200**, correct `<title>`). ✔
- `GET /api/regulatory/manifest` → verified dataset; `GET /api/regulatory/search?q=tinnitus` → 6260 / §4.87. ✔
- **`GET /api/auth/me` with no token → HTTP 401** (unauthorized API prevention, item 17). ✔
- **`POST /api/admin/regulatory/update` with no auth → HTTP 401** (admin gating, items 16/19). ✔
- Confirmed the app boots **without** `DATABASE_URL` (Insforge SDK is the DB), so staging never needs a
  direct production/Postgres connection.

### Document generation (synthetic fixtures)
- Exhibit auto-lettering (A–Z, A1…), page-reference validation, verification-gated export, dynamic Master
  Evidence Index, DOCX + PDF rendering — covered by `testPhase2` (13/13).

## B. Pending live staging (interactive — needs the running app)
Run these on the staging URL with synthetic accounts once provisioned:
1. Customer **registration** (synthetic) → email verification path
2. **Login / logout**
3. **Authentication & authorization** (session token, protected-route redirects)
4. **Dashboard navigation** (all sidebar items, mobile + desktop)
5. **Personal information** inputs (save/load)
6. **Military service history** inputs (add/delete)
7. **Document upload & organization** (file-type/size handling; temp lifecycle)
8. **Regulatory Reference Library** (section/code/keyword search; unverified-notice path)
9. **Personal Narrative generation** (builder → preview)
10. **Master Evidence Index** (auto-populate from exhibits)
11. **Exhibit numbering & page-reference validation** (gates on mismatch)
12. **Word export** (download + open)
13. **PDF export** (download + open)
14. **Session expiration** (inactivity warning → auto logout)
15. **Temporary document deletion** ("end session & delete")
16. **Administrative access controls** (admin-only import/update; non-admin 403)
17. **Unauthorized API access prevention** (unauthenticated calls → 401/403)
18. **Database security & data isolation** (user A cannot read user B's rows)
19. **Server-side restricted-functionality enforcement** across legacy + new routes (live)
20. **Runtime data-transmission review** (network trace of what is sent to the external AI)

## Notes
- Items 18 and the live portions of 17/19 should be exercised with **two synthetic accounts** to confirm
  cross-user isolation.
- IP and legally-unresolved functionality remain restricted for internal owner review; production
  restrictions stay in place during staging tests.
