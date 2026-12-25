# Phase II — Milestone 4 Report
## Comprehensive Document-Engine Validation & Medical-Record Processing

**Project:** VA Claim Navigator
**Owner:** Alexander M. Harris (Pinnacle AI Consulting)
**Date:** 2026-12-25
**Branch:** `claude/vcn-modernization-1797979802`
**Continued from:** Milestone 3 (commit `b7ee327`)

> Scope note: No real veteran records, no external AI calls or API charges, no production
> deployments, no merge into `main`, no Render resumption, no database migration/reset/reseed,
> no activation of Stripe/GoHighLevel/email/analytics, no deletion of InsForge resources, no
> change to product pricing or business rules. All validation below is OFFLINE with synthetic
> fixtures and mocked transports; live suites remain **PENDING** (staging not resumed).

---

## Part 1 — Milestone 3 Corrections (all 10 items)

| # | Item | Status | Where |
|---|------|--------|-------|
| 1 | Sensitive logging (diagnosis names, filenames, paths, raw AI output, error bodies) | **Done** | `ai-service.ts`, `routes.ts`, `index.ts` |
| 2 | `analyze-medical-records` ownership enforcement | **Done** | `routes.ts` |
| 3 | Anthropic/OpenAI image & PDF content translation | **Done** | `ai/content.ts`, `ai/providers/{anthropic,openai}.ts` |
| 4 | Real abort-signal cancellation + no overlapping retries + timer cleanup | **Done** | `ai/index.ts`, providers, `mock.ts` |
| 5 | `AI_MAX_RETRIES=0` respected | **Done** | `ai/config.ts` |
| 6 | Budget accounting (input+output+retries+concurrency) + documented limits | **Done** | `ai/index.ts`, `ai/config.ts` |
| 7 | Live CRUD consultation uses cancel endpoint (no DELETE route) | **Done** | `supabase/testCrudLive.ts` |
| 8 | Live-test safeguards (ref match, exact URL, ownership, redaction, cleanup verify, required-gate) | **Done** | `supabase/testCrudLive.ts` |
| 9 | Isolation/doc test cleanup removes only test-created objects | **Done** | `supabase/testIsolationLive.ts`, `testDocIsolationLive.ts` |
| 10 | Provider-neutral streaming research / non-streaming alternative preserved | **Verified** | `routes.ts`, `ai-service.ts` |

### Detail

1. **Logging.** Removed/redacted filename, diagnosis-name, file-path, raw-AI-response, and error-body
   log lines; HTTP middleware no longer logs response bodies. Proprietary prompt text was **not**
   touched (IP preserved).
2. **Ownership.** In Supabase mode the endpoint rejects `serverFilePath`, requires `objectPath`/`fileId`
   under the caller's `u/<uid>/` prefix (else 403), and downloads via the ownership-checked path. InsForge
   path unchanged.
3. **Content translation.** New `ai/content.ts` translates the app's InsForge/OpenAI-style parts
   (`image_url` data URL, `file.file_data` PDF data URL) into Anthropic's `image`/`document` base64 source
   blocks and OpenAI's native `image_url`/`file` shapes. System messages are hoisted to Anthropic's
   top-level `system` field. Verified by `test:ai-content` through a **mocked transport** (no network).
4. **Cancellation.** `withTimeout` now owns an `AbortController`, passes `signal` to the provider, aborts
   on deadline, and always clears the timer; retries are awaited to completion/abort so they never overlap.
   The mock honors the signal.
5. **Retries.** New `envIntNonNeg` makes an explicit `AI_MAX_RETRIES=0` mean exactly one attempt
   (regression-tested).
6. **Budget.** Per-attempt input-token charging (retries included), output-token charging on success, and
   an `AI_MAX_CONCURRENT` gate. The per-process, in-memory nature of these counters is documented inline as
   a backstop (not fleet-wide billing).
7–9. **Live/isolation tests.** Consultations use `POST /:id/cancel`; cross-user mutations must be denied;
   cleanup deletes only tracked ids/keys and **verifies** each removal; isolation tests now delete the
   single created object instead of the whole namespace.
8. **Safeguards.** `assertLiveStagingSafe()` requires the Supabase API ref, DB project ref, and exact
   staging app URL to agree before any request; login diagnostics are redacted. `REQUIRE_LIVE_VERIFICATION=true`
   turns missing config into a **hard failure** so a required live gate cannot silently pass (verified: exit 1).
10. **Streaming.** The active `/api/ai/research` route uses the **non-streaming** `getFeatureResearch`,
    which flows through the provider abstraction — fully functional in all providers. `streamFeatureResearch`
    (InsForge-only) is an unused export; no silent feature loss.

---

## Part 2 — Document Engine Validation

**Input processing** (`test:docengine`, offline, mocked AI) — synthetic fixtures:
text-layer PDF, multi-page PDF, PNG image, DOCX, corrupted PDF bytes, unsupported type, pre-extracted
text. All are handled gracefully, route through the abstraction, and — critically — **yield zero
fabricated diagnoses** (the mock never returns diagnosis JSON, so a correct pipeline invents nothing).
Unsupported/corrupted inputs fail gracefully (empty structured result or handled throw), never a false
success.

**Output generation** (`test:phase2`) — DOCX is a valid zip containing `word/document.xml`; PDF carries
`%PDF-` header and `%%EOF`; exhibit lettering (Master Evidence Index) sequences `A…Z, A1…`; export is
gated when the document is unverified or exhibits exceed sources; no fabricated page counts or agency
addressing in output.

### Known gap (reported, not hidden)
- **Scanned-PDF OCR depends on the InsForge `fileParser` (mistral-ocr).** In non-InsForge mode, scanned
  (image-only) PDFs cannot be OCR'd. Text-layer PDFs, images (vision), DOCX, and pre-extracted/client-side
  text all work through the provider abstraction. Closing this gap requires a provider-neutral OCR path
  (e.g. vision-model OCR or client-side OCR) and is proposed for a later milestone.

---

## Part 3 — Proprietary Claims Framework Preservation

No proprietary assets were altered. Preserved intact: 38 CFR Parts 3 & 4 references, diagnostic-code
tables, service-connection theories (direct/secondary/aggravation/presumptive), PACT Act content,
functional-impairment and DBQ language, C&P considerations, Form 21-526EZ / 20-0995 framing, exhibit
identification, and the Master Evidence Index. AI prompt text was left untouched.

**Anti-fabrication safeguards (verified):**
- `verifyDataset` confirms unknown diagnostic codes / sections return an *unverified* notice (no guessing)
  and that diagnostic codes carry no fabricated rating arrays.
- `test:phase2` confirms export rejects unverified documents and out-of-range exhibit references.
- `test:docengine` confirms malformed/empty AI output does not inject diagnoses.
- Content distinction (documented evidence vs. veteran-reported vs. AI-generated) is enforced by the
  existing narrative model's verification gating; no change needed.

---

## Part 4 — Offline Test Results

```
tsc --noEmit ............... 0 errors
test:guards ................ PASS
test:rls ................... PASS
test:atomic ................ PASS (4)
test:providers ............. PASS (11)
test:perms ................. PASS
test:analytics ............. PASS
test:mapping ............... PASS (8)
test:adapter ............... PASS (25)
test:ai .................... PASS (21)   ← +4: retry=0, abort, concurrency, input-budget
test:ai-content ............ PASS (4)    ← NEW: Anthropic/OpenAI serialization via mocked transport
test:docengine ............. PASS (8)    ← NEW: synthetic fixtures, anti-fabrication
test:phase2 ................ PASS        ← document output (DOCX/PDF/exhibits/gating)
verifyDataset .............. PASS        ← regulatory anti-fabrication
client build ............... OK
test:crud .................. PENDING (fails hard under REQUIRE_LIVE_VERIFICATION=true)
test:docs / test:isolation . PENDING (fail-closed; staging not configured)
```

No external AI calls were made; both real providers are inert without a server-side key and were
exercised only through injected mock transports.

---

## Remaining Limitations
- **Scanned-PDF OCR** still requires InsForge `fileParser` (see Part 2 gap).
- **AI usage counters** are per-process and in-memory (backstop, not billing).
- **Live verification** (CRUD, isolation, doc isolation) is PENDING pending staging resumption; the suites
  are guarded and refuse any non-staging target.

## Remaining InsForge Dependencies (provider-gated)
`server/insforge*.ts`, `insforge-auth`, `insforge-storage(-service)`, the InsForge AI provider, the
`fileParser` OCR path, and the InsForge branches of `auth-provider`/`storage-provider`/`routes`/`index`.
All are gated behind `BACKEND_PROVIDER=insforge` (production) and preserved unchanged; Supabase mode uses
the Supabase seams.

## New Commit
`<filled on commit>` — branch `claude/vcn-modernization-1797979802`.

**Stop point:** Awaiting authorization before Milestone 5.
