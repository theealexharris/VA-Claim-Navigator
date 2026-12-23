# VA Claim Navigator — Phase A Report (Increment 1)

**Branch:** `claude/vcn-modernization-<ts>` (from `main` @ `c3c530c`). **Not merged. Not deployed.**
**Constraints honored:** no pricing/Stripe/checkout/billing changes; IP, AI engine, regulatory
data, and original templates preserved; individualized-claims production restrictions maintained.

## Delivered this increment
1. **Design system (items 1, 2):** modernized brand palette — navy (primary), **charcoal** and
   **muted gold** tokens added in `client/src/index.css` (muted gold `#b8932f`, charcoal `#333b47`),
   white / light-gray backgrounds. Cascades app-wide via Tailwind tokens.
2. **Regulatory Reference Library (item 9) — NEW, powered by the imported Part 4 DB:**
   `client/src/pages/RegulatoryLibrary.tsx` at `/dashboard/regulatory` (+ sidebar nav).
   - Searchable by section (`4.71a`), diagnostic code (`5003`), or keyword.
   - Shows the **verified dataset banner** (version `1.0.0+2026-12-21`, effective 2026-12-21,
     97 sections · 835 codes, checksum) from `GET /api/regulatory/manifest`.
   - Section detail renders the **verbatim** official text + source link; diagnostic-code detail
     shows the verified citation and links to its governing section.
   - Unknown lookups show the explicit **"unverified" notice** — never a guess.
3. **Visual direction prototype + screenshot (for your review):**
   `docs/modernization/design/homepage-prototype.html` → `homepage-prototype.png`. Shows the
   redesigned homepage (headline "Your Service. Your Story. Your Control."), the three primary CTAs
   (Explore Free Resources / View Software Demo / Explore Peer-to-Peer Consulting), a live
   Regulatory Library preview with **real** dataset samples, and three service categories **with no
   pricing and no checkout**.

## Already completed in earlier phases (items 6, 7, 8, 15)
- Personal narrative + document workflow, **Word (.docx) and PDF export**, **dynamic Master Evidence
  Index** with automatic exhibit lettering/page-range validation, and session-only data with explicit
  deletion — all shipped in Phase 2 (`/dashboard/narrative`).

## Tests / QA
- `tsc` clean on all new code (only the pre-existing `pg` types note).
- Regulatory regression: `testRegulatory.ts` ALL PASS; dataset intact (`ingested`, 97/835, 2026-12-21).
- Screenshot verified visually.

## Outstanding (next increments — no blockers)
- Item 3/4: homepage + dashboard applied in the live React app (pending your approval of the visual
  direction shown in the screenshot, so I don't rework it twice).
- Items 10, 11, 12: Free Education Center, Software info page, Peer-to-Peer page (no pricing).
- Items 13, 14: Compliance Center draft pages + Statement of Work + Client Acknowledgment (drafts).
- Item 16: GoHighLevel **preparation** only (config scaffold + env doc; no activation without approval).
- Item 5: WCAG 2.2 AA pass across new pages.
- Item 17: expand automated UI/regression tests.

## Approval requested
- **Visual direction:** please review the attached screenshot. On your OK, I'll apply this design to
  the live homepage and dashboard (vs. only the prototype), so I build it once.
