# ⚠️ RESTRICTED — Legacy Claim-Directed Statement Specification (NON-PRODUCTION)

**Status:** RESTRICTED. For **owner and qualified legal counsel review only.**
**Not production. Not commercially available.** Do **not** wire this to any public route,
checkout, or document export until it has received the regulatory review and written
authorization described in the Master Development Directive §10, §15.

> This specification preserves the *organizational architecture* of the original
> claim-directed statement (the attached `.doc`) for attorney review. **All real
> veteran facts have been removed** — no real names, SSNs, branches, conditions,
> diagnostic codes, ratings, dates, exhibit linkages, or page counts. Everything
> below is either a neutral structural placeholder or clearly-labeled `{{synthetic}}`.
> This document asserts nothing and generates nothing.

## Why this is restricted
The legacy statement is a **claim-directed legal document**: it is addressed to the VA
Claims Intake Center, references VA Form 21-526EZ, asserts direct/secondary service
connection and aggravation, requests specific rating percentages, assigns diagnostic
codes, and cites case law. Per directive §15, such functionality may implicate
38 U.S.C. §§ 5901–5905 and 38 C.F.R. §§ 14.627–14.636 (accreditation) and must not be
commercially enabled for multiple paying customers without legal authorization. The
directive instructs that 38 C.F.R. § 14.630 **not** be assumed to be an exemption.

## Legacy section architecture (structure only — no content generation)
1. **Addressing block** — *(legacy addressed a government agency; REMOVED from any public path)*
2. **Initial / supplemental claim language** — framing of "new" primary claims under the AMA.
3. **Duty-to-assist framing** — references to 38 C.F.R. § 3.159 and the AMA.
4. **Primary claim blocks (repeating)** — per condition:
   - Condition name `{{synthetic.conditionName}}`
   - Theory: direct / secondary / aggravation
   - Functional-loss narrative
   - Requested rating `{{synthetic.requestedRating}}`
   - Diagnostic code `{{synthetic.diagnosticCode}}` *(must come from an authoritative
     38 C.F.R. Part 4 source, not an LLM — see §9)*
   - Exhibit linkage `{{synthetic.exhibitRefs}}`
5. **Secondary ("2nd secondary") claim blocks (repeating, optional)** — omit entirely if none.
6. **Mental-health proof section (optional)** — omit entirely if no mental-health claims.
7. **Legal framework** — citations to 38 U.S.C. §§ 1110/1131, 38 C.F.R. Part 3/Part 4,
   benefit-of-the-doubt, and case law. *(Citations must be verified against official
   sources; none may be fabricated.)*
8. **Conclusion / rationale** — legal conclusion block.
9. **Signature block.**
10. **Master Evidence Index** — claim-specific exhibit linkage with page ranges.

## De-identification rules applied
- Removed: all sample conditions, branch defaults, fixed dates, rating percentages,
  example medical events, the hardcoded **160-page** count, and duplicated passages.
- Replaced with: neutral structure + `{{synthetic.*}}` placeholders.
- Any future test/demo of this spec uses **synthetic data only**; no real veteran
  information is retained in the repository.

## Required gates before ANY production use
- [ ] Written owner authorization.
- [ ] Qualified legal-counsel review of accreditation posture (§15).
- [ ] Authoritative, versioned 38 C.F.R. Part 4 dataset wired in (no LLM-invented codes/citations).
- [ ] Server-side restriction so the generator is unreachable by public API/hidden routes.
- [ ] Verified data-processing posture for any model that sees claim content (§14).

Until every box above is checked, this remains a specification only.
