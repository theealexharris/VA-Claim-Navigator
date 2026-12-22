# VA Claim Navigator — Initial Modernization Audit & Implementation Roadmap

**Prepared for:** Alexander M. Harris / Pinnacle AI Consulting
**Scope:** Response to the Master Development Directive (modernization, not rebuild)
**Branch:** `claude/vcn-modernization-<ts>` (created from `main` @ `c3c530c`)
**Rollback point:** tag `rollback/pre-modernization-<ts>` @ `c3c530c`
**Status:** Phase 0 — audit only. No production deploy, no payment changes, no new feature activation.

> This is an engineering audit, **not legal advice**. Items marked **[LEGAL REVIEW]** must be reviewed by qualified counsel and the owner before implementation. Do not treat this document as a compliance certification.

---

## 1. Existing Architecture (as found)

| Layer | Technology |
|---|---|
| Frontend | React 19 + Vite 7 + TypeScript, Tailwind, Radix UI, wouter routing |
| Backend | Node.js + Express 4 (`server/`), TypeScript via `tsx` |
| Auth | Insforge (JWT), `server/insforge-auth.ts` |
| Database | Insforge SDK (PostgreSQL-backed) + Drizzle config present |
| Payments | Stripe (`stripeService.ts`, `webhookHandlers.ts`) — Pro/Deluxe/Business price IDs via env |
| AI | **Insforge AI gateway → `openai/gpt-4o-mini`** (`server/ai-service.ts`) |
| Email | Nodemailer (`server/mailer.ts`), SMTP via env |
| Doc parsing | `mammoth` (reads uploaded .docx), `pdf-parse`, `pdf-lib` |
| Hosting | Render (deploys from `main`); `vercel.json` also present (legacy) |
| File storage | Insforge storage + local temp dir (`TEMP_UPLOAD_DIR`), cleanup job |

Outbound runtime connections observed: Insforge API/AI, Stripe API, SMTP host, Google Fonts/Analytics (client), Meta Pixel (client).

---

## 2. Feature Inventory → Disposition

### ✅ RETAIN (functioning, low risk)
- React/Vite architecture, Insforge auth, Stripe checkout plumbing, Nodemailer booking emails.
- SSN handling: **session-only** (sessionStorage), never persisted to DB/localStorage — already aligns with directive §14.
- CORS allowlist, `trust proxy`, rate limiting, security headers, email header sanitization (added this engagement).
- Affiliate portal + booking calendar (recently built).

### 🔧 IMPROVE
- Website IA, pricing transparency, WCAG 2.2 AA pass, navigation/onboarding (§4–§7).
- Dashboard module organization (§8).
- Logging hygiene / orphaned-upload cleanup verification (§14).

### 🏗️ RECONSTRUCT
- **Document-generation engine (§10, §12, §13):** No DOCX-generation library exists (`docx`/`officegen`/`docxtemplater` absent). "Word export" is currently AI-text/HTML, not a structured, paginated DOCX with a validated exhibit index. Requires a real templating engine (recommend `docx` npm) separated from legal analysis.
- **Statement template:** must be de-identified and split into (a) neutral public template and (b) restricted legacy claim spec.

### ⚖️ [LEGAL REVIEW] — gated; do NOT enable without authorization
- **"Intelligent Claim Builder" / claim memorandum generator** (`generateClaimMemorandum`, `ai-service.ts`): identifies claimable conditions, assigns diagnostic codes, requests rating %s, builds legal arguments, cites case law. Directive §8/§10/§15 require this be **restricted server-side** and legally reviewed; it may implicate 38 U.S.C. §§5901–5905 / 38 C.F.R. §§14.627–14.636 accreditation rules.
- **Premium $1,500 peer-to-peer consulting checkout** (§6): do not activate until scope confirmed against the SOW.
- **Regulatory citations/diagnostic codes:** appear **LLM-generated**, not from an authoritative embedded 38 C.F.R. Part 4 dataset. Directive §9 forbids inventing citations and requires an "unverified" notice.

---

## 3. Critical Findings (ranked)

1. **[CRITICAL — PRIVACY] External LLM processes claim/medical data.** `ai-service.ts` sends user condition/medical content to `openai/gpt-4o-mini` via the Insforge AI gateway. The directive (§14) says the owner asserts "external LLMs are not used during production processing." **That assertion is not supported by the code.** Action: either (a) correct the public representation, or (b) obtain/verify a Business Associate / DPA with the processor and disclose it. Until resolved, do **not** advertise "no external LLM / zero retention."
2. **[CRITICAL — LEGAL REVIEW] Claim-specific legal generation is publicly reachable.** The claim memorandum/condition-identification features produce rating requests, diagnostic codes, and legal arguments for paying customers. §15 requires server-side restriction so these cannot be reached via direct API calls until authorized.
3. **[HIGH] Invented regulatory content risk.** No structured 38 C.F.R. Part 4 source dataset found; codes/citations are model-produced. §9 requires authoritative sourcing + visible "unverified" notice, and forbids fabricated codes/citations.
4. **[HIGH] Template contains hardcoded sample veteran facts** (knees, TBI, PTSD/MDD, 160-page count, specific dates/exhibits). §10 requires removal from production templates; synthetic data only; no real veteran info in the repo.
5. **[MEDIUM] Word export is not a structured DOCX engine.** Needs reconstruction for §13 formatting standards and §12 exhibit index with page-range validation.
6. **[MEDIUM] Dual hosting config** (`vercel.json` + Render). Confirm single source of truth to avoid split deploys.

---

## 4. Template Reconstruction Plan (§10–§12)

**Separate formatting from legal analysis.** Two artifacts:

- **(A) Public template — "PERSONAL MILITARY SERVICE NARRATIVE AND SUPPORTING DOCUMENT INDEX"** (Sections I–IX per directive). Neutral, not addressed to any agency, no VA form number, no legal conclusions, user-editable. Conditional "records received?" logic (Yes/No/Unknown) with **no invented 160-page count** and no claims of records being lost/withheld.
- **(B) Legacy claim spec — restricted, non-production.** Preserves the original organizational architecture (direct/secondary connection, aggravation, diagnostic codes, rating %s, legal authority/citations, exhibit linkage, conclusions) as a **specification document for attorney/owner review only** — not a commercially available generator.

The current `.doc` will be de-identified; all real facts replaced with `{{placeholders}}` or synthetic test data.

---

## 5. Phased Roadmap (proposed — needs owner approval before each phase)

| Phase | Deliverables | Gating |
|---|---|---|
| **0 (this)** | Audit, roadmap, dev branch, rollback tag | none |
| **1** | De-identify template → public neutral template spec + restricted legacy spec; synthetic test fixtures | owner OK |
| **2** | DOCX rendering engine (`docx`), structured data models, dynamic exhibit index with page-range validation, Word/PDF export, editable preview | owner OK |
| **3** | Website IA + visual refresh (navy/charcoal/gold, WCAG 2.2 AA), pricing transparency, customer journey, consent (no pre-checked boxes) | owner OK |
| **4** | Dashboard module reorg (§8); public workspace must not auto-identify conditions/ratings | owner OK |
| **5** | Privacy & security audit report + fixes (log scrubbing, cleanup, isolation); **resolve external-LLM disclosure** | **[LEGAL REVIEW]** |
| **6** | Server-side feature restriction of legally-gated modules; Compliance Center draft pages; SOW draft | **[LEGAL REVIEW]** |
| **7** | GoHighLevel optional integration (contact-only, no sensitive data); automated tests; deployment + rollback docs | owner OK |

**Explicitly NOT done without written authorization:** activating premium checkout, enabling the claim-specific generator commercially, changing live Stripe prices, deploying to production, or publishing any legal/compliance representation.

---

## 6. Open Legal/Technical Questions (for owner + counsel)

1. Accreditation posture under 38 U.S.C. §§5901–5905 / 38 C.F.R. §§14.627–14.636 for the paid claim-assistance features — the directive says do **not** assume exemption.
2. Data-processing agreement status for the Insforge→OpenAI pathway; what veteran data may be transmitted, and retention by the processor.
3. Confirm the verified production price (directive says preserve unless owner authorizes change).
4. Whether any real 38 C.F.R. Part 4 dataset exists elsewhere to import, or whether a verified dataset must be sourced.
5. Single hosting target (Render vs Vercel) going forward.

---

*Generated as Phase 0 of the modernization engagement. No functioning components were deleted; no production or payment settings were changed.*
