# Regulatory Dataset — Status: POPULATED & VERIFIED

**As of this commit, the 38 C.F.R. Part 4 dataset is populated from the owner-provided
official eCFR PDF** (`38 CFR Part 4 up to date as of 12-21-2026`).

| Field | Value |
|---|---|
| Status | `ingested` (verified) |
| Dataset version | `1.0.0+2026-12-21` |
| Effective date | 2026-12-21 |
| Sections | 97 (with verbatim section bodies) |
| Diagnostic codes | 835 (indexed to governing sections) |
| Source | Official 38 C.F.R. Part 4 (eCFR), via owner upload |
| Import method | manual (PDF) |
| Checksum | sha256 `4ed4b9ad6815…` |

## Verification spot-checks (from the live dataset)
- § 4.1 → "Essentials of evaluative rating" ✓
- § 4.71a → "Schedule of ratings—musculoskeletal system" ✓
- § 4.130 → "Schedule of ratings—Mental disorders" ✓
- DC 5003 → "Degenerative arthritis, other than post-traumatic" → § 4.71a ✓
- DC 9411 → "Posttraumatic stress disorder" → § 4.130 ✓
- DC 8045 → "Residuals of traumatic brain injury (TBI)" → § 4.124a ✓
- DC 7101 → "Hypertensive vascular disease …" → § 4.104 ✓
- Unknown code (e.g., 0000) → explicit "unverified" notice, never a guess ✓

## How it was imported
Official PDF → `pdftotext -layout` (local, no cloud converter) → `parsePdfText` (TOC-driven
headings; mid-paragraph cross-references rejected; verbatim section bodies; conservative
diagnostic-code index) → validation → `server/regulatory/data/38cfr-part4.json` → version history.

## Integrity notes
- Authoritative rating **criteria are preserved verbatim** inside each section's `body`
  (the diagnostic-code list is an index; its `ratings` arrays are intentionally empty so no
  criterion is ever paraphrased or invented).
- No LLM was used. Nothing was fabricated.

## Known minor item (for refinement)
- § 4.150 (the last section) absorbs trailing end-of-part text (any appendix/notes after the
  final heading). The content is verbatim and authoritative but over-attributed to 4.150; a
  future pass can add an end-of-part stop marker. Does not affect section/DC lookups.

## Tests
- `testPdf.ts` (PDF parser), `testRegulatory.ts` (store + no-fabrication), `testImport.ts`
  (manual-import flow) — all pass. `testImport.ts` restores the dataset after running so the
  committed verified data is preserved.
