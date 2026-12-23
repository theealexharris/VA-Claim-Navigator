# VA Claim Navigator — Phase A Report (Increment 2)

**Branch:** `claude/vcn-modernization-<ts>` (from `main` @ `c3c530c`). **Not merged. Not deployed.**
**Constraints honored:** no pricing/Stripe/checkout/billing changes; IP, AI engine, regulatory data,
original templates, Master Evidence Index, and completed document functionality preserved;
individualized-claims production restrictions maintained.

## Delivered this increment
1. **Brand applied via shared shell** — `client/src/components/marketing/MarketingShell.tsx`
   (navy/charcoal/white/muted-gold, shared Navbar/Footer, hero, sections, reusable government
   non-affiliation + non-advice disclosure).
2. **Free Veteran Education & Resource Center** — `/education` (item 10).
3. **Self-service Software info page** — `/software` (item 11); **no prices, no checkout**.
4. **Peer-to-Peer Consulting page** — `/consulting` (item 12); included vs expressly-excluded
   activities, **"not yet available for online purchase," no pricing, no checkout**; "Request
   Information" only.
5. **Legal & Compliance Center** — `/legal` (item 13); 12 policy documents listed as **DRAFTS**
   with a prominent review banner; SOW + Client Acknowledgment summarized.
6. **Statement of Work + Client Acknowledgment drafts** (item 14) —
   `docs/modernization/compliance/STATEMENT-OF-WORK.draft.md` and `CLIENT-ACKNOWLEDGMENT.draft.md`.
7. **Navigation** — Navbar updated (desktop + mobile) with Software / Education / Consulting / Legal.
8. **GoHighLevel preparation (inert)** — `server/integrations/gohighlevel.ts`: disabled by default,
   not wired to any route, enforces data-minimization (hard-blocks records/medical/narratives/SSN),
   permitted-source allowlist. **No external integration activated** (item 16).
9. **Accessibility assessment** (`ACCESSIBILITY-ASSESSMENT.md`) and **Deployment & Rollback Plan**
   (`DEPLOYMENT-AND-ROLLBACK-PLAN.md`).

## From earlier increments (this phase family)
- Design tokens + **Regulatory Reference Library** (`/dashboard/regulatory`) powered by the verified
  Part 4 dataset (97 sections / 835 codes, effective 2026-12-21).
- Narrative builder + **Word/PDF export** + **dynamic Master Evidence Index** + session deletion.

## Screenshots (desktop + mobile) — delivered to owner
Real, built-app screenshots captured via Playwright from the production `vite build`:
`home`, `education`, `software`, `consulting`, `legal` — each at desktop (1280) and mobile (390).
(Heavy PNGs are delivered directly and git-ignored to keep the repo lean; HTML prototype +
one homepage PNG remain in `docs/modernization/design/`.)

## Tests / QA
- `tsc` clean on all new code (only pre-existing `pg` note).
- `vite build` succeeds (production bundle).
- Regulatory + document test suites pass; dataset intact.

## Outstanding / recommendations
- Apply the brand to the **existing dashboard internals** and remaining legacy pages for full
  consistency (in progress).
- Finalize the 10 remaining compliance drafts (beyond SOW + Client Acknowledgment) with counsel.
- Complete accessibility enhancements (skip link, reduced-motion, axe-core CI) before launch.
- A **working staging preview** requires a non-production Render environment or your authorization
  to deploy the branch to a staging URL — not done (no deploy without your authorization).

## No deployment
`main` untouched (`c3c530c`). Nothing deployed. Awaiting your authorization per the Deployment &
Rollback Plan.
