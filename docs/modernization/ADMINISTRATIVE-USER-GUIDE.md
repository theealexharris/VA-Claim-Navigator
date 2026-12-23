# VA Claim Navigator — Administrative User Guide

**Priority 7 deliverable.** For the owner/administrator. Covers the new/modernized features.

## 1. Access & roles
- **Admin access** is deny-by-default. Grant it by adding the admin email to the
  `REGULATORY_ADMIN_EMAILS` environment variable (comma-separated) or by assigning role=admin in Insforge.
- Regulatory admin endpoints (`/api/admin/regulatory/import`, `/update`) require admin auth.

## 2. Regulatory Reference Library (38 C.F.R. Part 4)
- **Customer view:** `/dashboard/regulatory` — search by section (e.g., `4.71a`), diagnostic code
  (e.g., `5003`), or keyword (e.g., `tinnitus`). Shows verbatim section text, effective date, and a link
  to the official eCFR source. Unknown items show an "unverified" notice (never a guess).
- **Current dataset:** 97 sections / 835 diagnostic codes, effective **2026-12-21**, checksum verified.
- **Updating the dataset (admin):**
  1. Obtain the official source (eCFR PDF or XML) for the new effective date.
  2. Use the admin import endpoint or `server/regulatory/importLocal.ts` (`importFromFile`) — PDFs are
     parsed via `pdftotext -layout`.
  3. The importer **validates** before writing and **appends a version-history entry**
     (`server/regulatory/data/version-history.json`). If validation fails, nothing is written.
  4. Verify with `npx tsx server/regulatory/verifyDataset.ts`.
- **Guides:** `docs/modernization/REGULATORY-IMPORT-GUIDE.md`, `REGULATORY-DATASET-STATUS.md`.

## 3. Personal Narrative workspace
- `/dashboard/narrative` — guided builder with live preview, exhibit auto-lettering, dynamic Master
  Evidence Index, verification gate, and **Word (.docx) / PDF** export.
- **Session & deletion:** data is session-only; "End session & delete my data" clears it.

## 4. Public/marketing pages
- `/education` (Free Resource Center), `/software` (self-service info — **no pricing/checkout**),
  `/consulting` (peer-to-peer — **no prices, not purchasable**), `/legal` (compliance center).
- Navbar links (desktop + mobile): Software / Education / Consulting / Legal.

## 5. Legal & Compliance Center
- `/legal` lists 12 **draft** documents. Source drafts: `docs/modernization/compliance/`.
- Edit any draft freely; see `COMPLIANCE-DOCUMENT-INVENTORY.md` for the legal-review flags.

## 6. GoHighLevel (inactive)
- Prepared but **disabled**. To evaluate activation (owner approval required): set `GHL_ENABLED=true`,
  `GHL_API_KEY`, `GHL_LOCATION_ID`. The module blocks sensitive data from the CRM by design.
  **Do not enable without owner authorization.**

## 7. Accessibility
- Run `npm run build:client && node scripts/a11y-scan.cjs` for an axe-core WCAG 2.2 AA scan.

## 8. Deployment
- See `DEPLOYMENT-AND-ROLLBACK-PLAN.md`. **No deploy/merge to production without owner authorization.**
- Pricing/Stripe/billing/checkout are unchanged and must not be modified without authorization.
