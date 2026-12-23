# VA Claim Navigator — Privacy & Cybersecurity Assessment

**Priority 7 deliverable.** Current state on the development branch. Findings are engineering
observations, not a formal audit or legal compliance opinion. ⚖️ = confirm with counsel/security review.

## Authentication & access control
- **Auth:** Insforge JWT; protected routes gated client-side (`ProtectedRoute`) and server-side via
  `requireInsforgeAuth()` on sensitive endpoints (narrative export/validate/delete, regulatory admin).
- **Admin gating:** regulatory import/update require `isAdmin()` — allowlist (`REGULATORY_ADMIN_EMAILS`)
  or role=admin, **deny-by-default**.
- **Recommendation ⚖️:** add server-side authorization tests; confirm Insforge token verification and
  rotation; add rate-limit/lockout on auth endpoints.

## Transport & network
- HTTPS in production (Render). **CORS wildcard removed** earlier; `trust proxy` configured for correct
  client IPs behind the proxy (rate limiting).
- Security headers (CSP, HSTS, X-Content-Type-Options, Referrer-Policy) ⚖️ — **recommend adding/auditing
  via helmet** with a tuned CSP (analytics/Stripe domains).

## Data minimization & sensitive data
- **SSN:** not required by the core narrative software; not persisted server-side in the narrative flow;
  masked in UI.
- **Narrative data:** session-only; not stored on our servers; user-initiated deletion endpoint.
- **Uploads:** processed as temporary files; scheduled orphaned-upload cleanup. ⚖️ confirm any files
  persisted to the storage backend and their retention.
- **Marketing CRM boundary:** GoHighLevel integration is **inert**; the prepared module hard-blocks
  records/medical/narratives/decision-letters/SSN from ever being sent, and restricts to an allowlist of
  permitted sources.

## Automated processing (AI) — disclosure gap to close ⚖️
- Certain analysis features transmit content to an **external AI processor** (`openai/gpt-4o-mini` via
  the Insforge AI gateway). This **contradicts any "no external LLM" representation** and must be
  disclosed (Automated Technology Disclosure + Privacy Policy drafts do this) and covered by a DPA.
- **Regulatory citations are NOT AI-generated** — they come from the verified Part 4 dataset.

## Input validation & abuse protection
- Rate limiting on document/regulatory routes; Zod/schema validation on inputs (expand coverage ⚖️).
- **Recommendation:** add file-type/size validation and AV scanning for uploads; add output-size caps
  (present for export validation).

## Logging & secrets
- Secrets via environment variables (Stripe, SMTP, Insforge). Do not log secrets or full PII.
- **Recommendation ⚖️:** confirm log retention/redaction; ensure no SSN/token in logs.

## Payments
- Stripe handles card data; we do not store full card numbers. **No pricing/Stripe/billing/checkout
  changes were made.** Peer-to-peer checkout remains **not activated**.

## Top recommendations before production launch
1. Add `helmet` with a tuned CSP and standard security headers. ⚖️
2. Finalize the Automated Technology Disclosure + DPA for the external AI processor. ⚖️
3. Add upload file-type/size validation (+ optional AV scan) and confirm temp-file lifecycle.
4. Add automated authorization/security regression tests.
5. Independent security review + privacy-law coverage review (CCPA/CPRA et al.). ⚖️
