# VA Claim Navigator — Regulatory Validation Report (38 C.F.R. Part 4)

**Priority 4 deliverable.** Verification of the **imported** dataset — no network calls, no LLM.
Reproduce with: `npx tsx server/regulatory/verifyDataset.ts`.

## Dataset under review
- Version: `1.0.0+2026-12-21` · Status: **ingested**
- Effective date: **2026-12-21** · eCFR issue date: **2026-12-21**
- Coverage: **97 sections**, **835 diagnostic codes**
- Checksum (sha256, truncated): `4ed4b9ad6815…` — **recompute matches manifest** ✔
- Source: official eCFR (`https://www.ecfr.gov/...title-38...part=4`), imported from the owner-supplied
  "38 CFR Part 4 up to date as of 12-21-2026" PDF via `pdftotext -layout` → structured parser.

## Verification results — ALL PASS
| Check | Result |
|---|---|
| Dataset is ingested | PASS |
| Structural validation (`validateDataset`) | PASS |
| Effective date present (ISO) | PASS |
| Every section carries official source URL + date | PASS |
| Every diagnostic code carries source + governing section | PASS |
| Checksum matches recomputed payload | PASS |
| Key rating-schedule sections present (16 checked) | PASS |
| Well-known diagnostic codes map to correct sections (5/5) | PASS |
| Section bodies retain **verbatim** rating text | PASS |
| Notes/exceptions preserved | PASS |
| Unknown diagnostic code → unverified notice (no guess) | PASS |
| Unknown section → unverified notice (no guess) | PASS |
| No fabricated rating arrays on diagnostic codes | PASS |

### Spot-checked diagnostic codes (code → governing section)
- 5003 (degenerative arthritis) → **4.71a** ✔
- 6260 (tinnitus) → **4.87** ✔
- 7101 (hypertension) → **4.104** ✔
- 8045 (TBI) → **4.124a** ✔
- 9411 (PTSD) → **4.130** ✔

### Key sections confirmed present
4.1, 4.2, 4.14, 4.16, 4.25 (combined-ratings table), 4.71a, 4.73, 4.85, 4.87, 4.97, 4.104, 4.114,
4.118, 4.124a, 4.130, 4.150.

## How accuracy is protected (no fabrication — directive §9)
- **Section bodies are stored verbatim** from the source; rating criteria, tables, notes, and
  exceptions are preserved as published rather than paraphrased.
- **Diagnostic codes carry `ratings: []`** — the system never invents numeric rating criteria; it
  points the user to the verbatim governing section text.
- **Unknown codes/sections return an explicit "unverified" notice** instead of a guess.
- The Regulatory Reference Library UI shows a verified-source banner with effective date + checksum,
  and links to the official eCFR source.

## Limitations / recommended follow-up
- Diagnostic-code **titles** are indexed conservatively from the source; a full per-code structured
  rating table (optional) could be added later **only** if sourced verbatim, not AI-generated.
- When `www.ecfr.gov` is reachable from the hosting environment, the automated `ingestEcfr` path can
  cross-check the imported dataset against the live API for the same effective date.
- Re-verify on each future import; the version-history ledger records every change.
