# VA Claim Navigator — Unresolved Issues & Recommendations

**Priority 7 deliverable.** Open items as of this build (dev branch). None blocks owner review/testing of
the completed work; items marked ⚖️ need independent legal/security review before commercial launch.

## Legal / compliance (⚖️ before commercial launch)
1. **Accreditation / 38 C.F.R. §14.630 applicability** — confirm whether recurring commercial claim
   assistance is permissible before enabling any individualized-claims functionality. (Restriction remains ON.)
2. **External AI processor disclosure + DPA** — certain analysis features call an external model
   (`openai/gpt-4o-mini`). Reconcile with prior "no external LLM" statements; execute a DPA. (Disclosed in
   draft Privacy Policy + Automated Technology Disclosure.)
3. **Finalize all 12 draft legal documents** with counsel (liability, disputes, refunds, privacy-law coverage).

## Accessibility
4. **Homepage (legacy) color contrast** — axe reports ~15 contrast nodes on the legacy homepage (muted-gold
   small text on light/navy, a near-invisible `#edeef1` element, green-on-green success text). The **new
   pages (Education/Software/Consulting/Legal) pass with 0 violations.** Recommend a focused homepage
   contrast pass (darken small gold text / use navy; fix the low-contrast nodes).
5. **Screen-reader pass** (VoiceOver/NVDA) on the narrative builder flow before launch.
6. Add axe-core scan to CI (`scripts/a11y-scan.cjs` provided).

## Security (recommended before production)
7. Add `helmet` + tuned CSP and standard security headers. ⚖️
8. Upload validation (file-type/size) + optional AV scan; confirm temp-file lifecycle end-to-end.
9. Automated authorization/security regression tests.

## Dashboard modernization
10. Internal dashboard uses the brand system via `DashboardLayout` (navy sidebar, gold accents) + shared
    tokens. A per-page visual polish pass across all legacy dashboard subpages is recommended for pixel
    consistency; functionality is unchanged.

## Staging / infrastructure
11. **Full application staging** (authenticated dashboard) requires a non-production hosting environment
    (e.g., Render staging) + **Insforge staging credentials** + separate approval for any hosting charge.
    A **static staging preview of the public pages** is provided (no backend required).

## Regulatory (enhancement, not a defect)
12. Optional: when `ecfr.gov` is reachable from hosting, cross-check the imported dataset against the live
    eCFR API for the same effective date; optionally add verbatim per-code rating tables (sourced, never
    AI-generated).

## Explicitly preserved (not issues)
- Pricing, Stripe, billing, checkout — **unchanged**. Peer-to-peer checkout **not activated**.
- GoHighLevel — **inactive** (prepared only).
- IP: AI engine, regulatory data, original templates, Master Evidence Index — preserved.
- `main` production branch — untouched at `c3c530c`.
