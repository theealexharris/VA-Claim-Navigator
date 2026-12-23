# VA Claim Navigator — Phase B Report: Authoritative 38 C.F.R. Part 4 Regulatory Dataset

**Branch:** `claude/vcn-modernization-<ts>` (from `main` @ `c3c530c`). **Not merged. Not deployed.**
**Principle:** No fabrication. Every code/section/citation must come from the official eCFR source.

## What was built (directive items 1–8)
| # | Requirement | Implementation |
|---|---|---|
| 1 | Structured DB from authoritative sources | `server/regulatory/schema.ts` + versioned dataset `server/regulatory/data/38cfr-part4.json`; ingestion targets the **official eCFR API** (`https://www.ecfr.gov/api/versioner/v1`) |
| 2 | Codes, sections, rating criteria, source refs, effective dates | Every record carries a `SourceRef` (official URL, `effectiveDate`, `eCFRIssueDate`, authority) |
| 3 | Version control + admin update mechanism | `DatasetManifest` (version, status, dates, `sha256` checksum, counts) + `POST /api/admin/regulatory/update` (deny-by-default admin gate) |
| 4 | Replace LLM citations with verified references | `verifiedCitationOrNotice()` returns a verified §/DC citation **or** an explicit "unverified" notice — never a model guess |
| 5 | Preserve IP | `ai-service.ts` **byte-identical to `main`**; original template, Master Evidence Index, internal model all intact |
| 6 | Maintain production restrictions | Individualized-claims routes unchanged; new routes are read-only reference + gated admin |
| 7 | No external LLM dependency | The subsystem uses **no LLM** — pure fetch + parse + lookup |
| 8 | Accuracy/functionality/security testing | `server/regulatory/testRegulatory.ts` — **14/14 pass** |

## Reference library API (read-only; verified or explicit notice)
- `GET /api/regulatory/manifest` — dataset version/provenance/status
- `GET /api/regulatory/section/:section` — verified section or unverified notice
- `GET /api/regulatory/diagnostic/:code` — verified DC or unverified notice
- `GET /api/regulatory/search?q=` — verified content only
- `POST /api/admin/regulatory/update` — triggers eCFR ingestion; **requires auth + `REGULATORY_ADMIN_EMAILS` allowlist (or role=admin)**

## Ingestion pipeline (`server/regulatory/ingestEcfr.ts`)
- Pure, unit-tested parsers: `parseStructureForPart4` (verified section index from eCFR structure JSON) and `parsePart4DiagnosticCodes` (conservative, verbatim DC extraction — skips anything it cannot extract cleanly).
- `ingest()` fetches the eCFR versions → structure → Part 4 full text, stamps the manifest (version, dates, checksum), and writes the dataset.

## Tests — 14/14 PASS (no network; synthetic eCFR-shaped fixture)
Parsers extract only Part 4 sections with headings + provenance; non-Part-4 excluded; conservative DC extraction; deterministic checksum; manifest/version control present; **unknown lookups return the unverified notice, never a guess**; citation-replacement returns a notice when unverified.

## ⚠️ Outstanding issue (owner action needed)
**`www.ecfr.gov` is not reachable from this development session** (the network policy blocks the host; both direct fetch and the fetch tool were refused). Therefore the real dataset currently ships **`status: "pending-ingestion"`** (empty) and the reference library returns the "unverified" notice rather than any invented content. The eCFR link you shared is exactly the right source — the blocker is network access, not the source.

**Two ways to populate the dataset (both already supported):**
1. **Allowlist the host** `www.ecfr.gov` for the session/environment, then I run:
   `NODE_USE_ENV_PROXY=1 npx tsx server/regulatory/ingestEcfr.ts`
2. **You run it** in any environment that can reach eCFR (same command); commit the produced `server/regulatory/data/38cfr-part4.json`.

Either way, `status` flips to `ingested`, the version/checksum/dates stamp in, and the reference library serves verified content automatically.

## Not done (by design)
- No production deploy; `main` unchanged. The verified dataset is empty until the authoritative host is reachable — on purpose, to avoid presenting any unverified regulatory content.
