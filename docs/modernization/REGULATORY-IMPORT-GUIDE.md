# Regulatory Dataset — Manual Import Guide (38 C.F.R. Part 4)

This lets you populate the verified regulatory dataset by downloading the official data
from eCFR yourself and importing it. Both import paths are supported and preserved:
**manual file import** (this guide) and **automatic eCFR ingestion** (when the host is reachable).

## 1. Download the authoritative file
Pick a **date** (today or the effective date you want), e.g. `2026-12-22`.

**Recommended — eCFR full XML of Part 4 (single machine-readable file):**
```
https://www.ecfr.gov/api/versioner/v1/full/2026-12-22/title-38.xml?part=4
```
Save it as `title-38-part-4.xml`. **Format: XML.**

*Alternative (section index only, JSON):*
```
https://www.ecfr.gov/api/versioner/v1/structure/2026-12-22/title-38.json
```

You can also use the **Download** button on the Part 4 page
(`https://www.ecfr.gov/current/title-38/chapter-I/part-4`) and choose **XML**.

## 2. Import it — two options

### Option A — attach the file here
Upload the downloaded `.xml` (or `.json`) in chat and tell me the **effective date** you used.
I will run the importer, validate the data, and populate `server/regulatory/data/38cfr-part4.json`
on the development branch.

### Option B — run the importer yourself (any environment)
```
npx tsx server/regulatory/importLocal.ts path/to/title-38-part-4.xml --date=2026-12-22
```
Then commit the updated `server/regulatory/data/38cfr-part4.json`.

### Option C — in-app admin import (once deployed)
`POST /api/admin/regulatory/import` with `{ content, effectiveDate }` (admin-gated via
`REGULATORY_ADMIN_EMAILS`). The automatic path is `POST /api/admin/regulatory/update`.

## 3. What happens on import
1. The file is parsed with the authoritative parsers (eCFR XML sections + conservative
   diagnostic-code extraction, or structure-JSON section index).
2. The data is **validated**: section numbers (`4.x`), non-empty headings, source URLs,
   ISO effective dates, 4-digit diagnostic codes, rating-percent ranges, checksum, and a
   completeness check.
3. **Only if validation passes** is the dataset written and marked `ingested`/verified
   (directive §8). On failure, nothing is overwritten and you get the error list.
4. A snapshot is appended to `server/regulatory/data/version-history.json` (version history).

## 4. Verify after import
- `GET /api/regulatory/manifest` → `status: "ingested"`, version, checksum, counts, dates.
- `GET /api/regulatory/section/4.71a` and `GET /api/regulatory/diagnostic/5003` → verified data.
- `GET /api/regulatory/history` → version history.

Until a successful import, the reference library returns an explicit **"unverified" notice**
and never a guessed code or citation.
