# VA Claim Navigator — Compliance Document Inventory

**Priority 7 deliverable.** All documents are **DRAFTS** for owner review; none is final or legal advice.
The owner has full access to review and edit every document (files under `docs/modernization/compliance/`).
⚖️ = contains provisions flagged as requiring independent legal review before commercial implementation.

| # | Document | File | Status | Legal review |
|---|---|---|---|---|
| 1 | Terms and Conditions | `compliance/TERMS-AND-CONDITIONS.draft.md` | DRAFT | ⚖️ liability, disputes, UPL |
| 2 | Software License Agreement | `compliance/SOFTWARE-LICENSE-AGREEMENT.draft.md` | DRAFT | ⚖️ scope, warranty |
| 3 | Privacy Policy | `compliance/PRIVACY-POLICY.draft.md` | DRAFT | ⚖️ analytics consent, state laws |
| 4 | Automated Technology Disclosure | `compliance/AUTOMATED-TECHNOLOGY-DISCLOSURE.draft.md` | DRAFT | ⚖️ external AI/DPA |
| 5 | Non-Attorney Disclaimer | `compliance/NON-ATTORNEY-DISCLAIMER.draft.md` | DRAFT | ⚖️ UPL wording |
| 6 | Accreditation Disclosure | `compliance/ACCREDITATION-DISCLOSURE.draft.md` | DRAFT | ⚖️ §14.630 applicability |
| 7 | Government Non-Affiliation Notice | `compliance/GOVERNMENT-NON-AFFILIATION-NOTICE.draft.md` | DRAFT | low |
| 8 | Payment and Refund Policy | `compliance/PAYMENT-AND-REFUND-POLICY.draft.md` | DRAFT | ⚖️ refund terms (no system change) |
| 9 | Data Retention and Deletion Policy | `compliance/DATA-RETENTION-AND-DELETION-POLICY.draft.md` | DRAFT | ⚖️ durations, rights |
| 10 | Acceptable Use Policy | `compliance/ACCEPTABLE-USE-POLICY.draft.md` | DRAFT | low |
| 11 | Client Acknowledgment Agreement | `compliance/CLIENT-ACKNOWLEDGMENT.draft.md` | DRAFT | ⚖️ scope/consent |
| 12 | Peer-to-Peer Consulting Statement of Work | `compliance/STATEMENT-OF-WORK.draft.md` | DRAFT | ⚖️ scope/fee/governing law |

## Highest-priority provisions for independent legal review
1. **Accreditation / §14.630 applicability (#6)** — do NOT assume an exemption permits recurring
   commercial claim assistance; confirm before enabling any individualized-claims functionality.
2. **External AI processing disclosure + DPA (#4, #3)** — reconcile with prior "no external LLM" claims.
3. **Liability/disclaimers, disputes/arbitration, governing law (#1, #2, #12).**
4. **Refund terms and checkout consent (#8)** — without changing existing payment systems.
5. **Privacy-law coverage and consumer rights (#3)** — CCPA/CPRA and others as applicable.

## On-site presentation
The Legal & Compliance Center (`/legal`) lists all 12 with a prominent **DRAFT — pending review** banner.
