# VA Claim Navigator — Original Statement Template and Internal Development Specification

**Owner:** Alexander M. Harris (Pinnacle AI Consulting) — **full access to review, edit, develop, and test.**
**Classification:** Internal development specification and company intellectual property.
**Development:** Active. The owner may continue developing and testing these internal artifacts
without requiring an attorney to participate in the software development process.
**Production:** Individualized-claims functions remain **production-access-restricted pending
regulatory resolution** (see the separate list in `IMPLEMENTATION-REPORT.md`). Restriction applies
to *public/commercial activation*, not to internal development, editing, or synthetic testing.

> This specification **preserves** the original statement template's organizational structure,
> conditional logic, document formatting, regulatory reference architecture, and Master Evidence
> Index as company IP. Only **real veteran facts** have been removed from the repository and
> replaced with neutral placeholders or clearly-labeled `{{synthetic}}` values (directive §10:
> "Do not retain real veteran information in the source repository"). Nothing here is deleted or
> simplified beyond that de-identification.

---

## A. Preserved organizational structure (original statement template)
The original statement is a claim-directed document. Its full section architecture is preserved:

1. **Header / addressing block** — *(original addressed a VA intake center and referenced
   VA Form 21-526EZ "Fully Developed Claim". Retained in this internal spec for fidelity; the
   public template in `PUBLIC-personal-military-service-narrative.md` is the neutral, agency-free version.)*
2. **Opening statement** — submission framing, totality-of-circumstances language, branch-of-service
   merge field, active-duty framing, assertion of secondary conditions where applicable.
3. **Conditional military-records logic** — see Section B.
4. **Duty-to-assist framing** — references to 38 C.F.R. § 3.159 and the AMA (38 CFR Parts 3, 8, 14, 19, 20).
5. **Primary claim blocks (repeating)** — one per condition; fields in Section D.
6. **Secondary ("2nd Secondary") claim blocks (repeating, optional)** — omitted entirely when none.
7. **Mental-health proof section (optional)** — omitted entirely when no mental-health claims.
8. **Legal framework** — 38 U.S.C. §§ 1110/1131; 38 C.F.R. Part 3 & Part 4; benefit-of-the-doubt
   (38 U.S.C. § 5107(b)); case citations. *(Citations must be verified against official sources;
   none may be fabricated — directive §9.)*
9. **Conclusion / rationale.**
10. **Signature block** (name format, phone, email merge fields).
11. **Master Evidence Index** — see Section C.

## B. Conditional military-records logic (preserved)
User question: **"Have you received the military and personal records you intended to obtain?"**
with **Yes / No / Unknown** branches.

- The original template's two narrative variants are preserved as **optional, user-confirmed**
  statements (one for "complete," one for "incomplete").
- **De-identification:** the hardcoded **160-page** quantity is removed. Any page count is rendered
  only if the **user supplies an actual number** (`{{records.pagesReceived}}`), never invented.
- The document does not assert that records were lost, withheld, destroyed, or improperly processed,
  and does not infer causation or eligibility from missing records.

## C. Master Evidence Index (preserved format)
Dynamic exhibit index supporting `A–Z`, then `A1–Z1`, `A2–Z2`, and further sequential groups.
Each entry preserves the original fields:

```
EXHIBIT {{id}} — {{userConfirmedTitle}}
Document type: {{type}}
Source file: {{sourceFilename}}
Document location: Pages {{pageStart}}–{{pageEnd}}      ← validated against the source's real page count
Document date (if provided): {{date}}
Contents / description: {{neutralDescription}}
Corresponding claims (internal spec only): {{claimRefs}}  ← claim linkage lives ONLY in the
                                                            restricted internal model, never the
                                                            public neutral template.
Notes (optional): {{notes}}
```
The index may organize files but must not invent evidence, page references, diagnoses, dates,
conditions, or medical opinions. User verification is required before final export.

## D. Primary / secondary claim block fields (internal model — production-restricted)
Preserved as company IP in `server/documents/internal/original-statement.model.ts`. Fields:
condition name, theory (direct / secondary / aggravation), functional-loss narrative,
**diagnostic code** `{{synthetic.diagnosticCode}}`, **requested rating** `{{synthetic.requestedRating}}`,
exhibit linkage, and claim numbering. These individualized-claims fields are the functions that
remain **production-access-restricted pending resolution** (directive §15).

## E. Regulatory reference architecture (preserved)
The original references 38 C.F.R. Part 4 diagnostic codes and Part 3 provisions. The preserved
architecture distinguishes:
- a **public regulatory reference library** (general educational lookup), from
- **automated application of regulations to individual customer records** (individualized-claims
  function; restricted).
Diagnostic codes and citations must come from an **authoritative, versioned 38 C.F.R. Part 4
dataset** — not an LLM — and a visible notice must appear if regulatory information has not been
verified against official sources (directive §9).

## F. De-identification applied (and nothing else removed)
- Removed from the repository: real names, SSNs, branch defaults, sample conditions, fixed dates,
  rating percentages, example medical events, the hardcoded 160-page count, and duplicated passages.
- Preserved: the complete organizational structure, conditional logic, formatting, regulatory
  reference architecture, and Master Evidence Index described above.
- Testing/demos use **synthetic data only** (`synthetic-original-fixture.json`).
