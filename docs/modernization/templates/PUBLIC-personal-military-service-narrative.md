# PERSONAL MILITARY SERVICE NARRATIVE AND SUPPORTING DOCUMENT INDEX

**Template ID:** `public-personal-military-service-narrative`
**Status:** Public, production-eligible (neutral; no claim-specific legal analysis)
**Version:** 1.0 (draft for owner review)

> **What this is / is not.** This is a personal, user-authored narrative and a user-organized index
> of the user's own documents. It is **not** an official VA form, a legal memorandum, a medical
> opinion, a government application, or an automatically generated claims submission. It is **not**
> addressed to any government agency and carries **no VA form number**. The user reviews and edits
> all content and may export their own information.

All bracketed `{{tokens}}` are user-supplied or system-merged values. **No facts are hardcoded.**
Fields left blank are omitted from the rendered document. No section asserts legal conclusions,
service connection, diagnoses, eligibility, or ratings.

---

## I. Personal Information
- Full name: `{{personal.fullName}}`
- Preferred contact phone: `{{personal.phone}}` *(format `(###) ###-####`; omit if blank)*
- Preferred contact email: `{{personal.email}}` *(omit if blank)*
- Mailing location (optional): `{{personal.city}}, {{personal.state}}`

> SSN is **not** included in this document by default. If the user explicitly opts in, only a
> masked reference (`XXX-XX-{{personal.ssnLast4}}`) is shown, and the value is held in session only.

## II. Military Service History
- Branch of service: `{{service.branch}}`
- Service component (optional): `{{service.component}}` *(e.g., Active Duty, Reserve, National Guard)*
- Service dates (optional): `{{service.startDate}}`–`{{service.endDate}}`
- Separation document on file (optional): `{{service.hasDD214 ? "DD-214 available" : ""}}`

## III. Personal Experiences and Background
Free-text, user-authored. Rendered verbatim from `{{experiences.body}}`.
No system-generated causation, medical, or legal language is inserted here.

## IV. Availability of Personal Records  *(conditional — see records logic)*
Driven by the user's answer to:
**"Have you received the military and personal records you intended to obtain?"**

- **Yes** → optional user-confirmed statement:
  *"I have received the records I intended to obtain in connection with organizing my personal
  information."* (Optional detail fields below.)
- **No** → optional user-confirmed statement:
  *"Some of the records I requested remain unavailable to me at this time."* (Optional detail fields below.)
- **Unknown** → *"I cannot confirm whether my records are complete,"* **or** the user may omit this section entirely.

Optional detail fields (shown only if provided; never auto-filled):
`{{records.requested}}`, `{{records.dateRequested}}`, `{{records.received}}`,
`{{records.stillUnavailable}}`, `{{records.pagesReceived}}` *(only if the user supplies a number)*,
`{{records.userExplanation}}`.

> The document **never** states that records were lost, withheld, destroyed, or improperly processed,
> and **never** inserts a fixed page count (no "160 pages" or any invented quantity).

## V. User-Provided Personal Observations
User-authored observations, rendered verbatim from `{{observations.body}}`.

## VI. User-Provided Additional Information
Any additional user-authored content, rendered verbatim from `{{additional.body}}`.

## VII. Personal Document Index
A user-organized index of the user's own uploaded documents. See the Exhibit Index engine spec.
Each entry is **user-confirmed**; the system does not invent titles, dates, page ranges, or descriptions.

Rendered example (synthetic):
```
EXHIBIT A — {{exhibit.title}}
Document type: {{exhibit.type}}
Source file: {{exhibit.sourceFilename}}
Document date (if provided): {{exhibit.date}}
Document location: Pages {{exhibit.pageStart}}–{{exhibit.pageEnd}}
Description: {{exhibit.description}}
Notes (optional): {{exhibit.notes}}
```

## VIII. User Review and Verification
A user-confirmed acknowledgment that the user has reviewed the content and that it reflects their own
information, rendered from `{{verification.statement}}` with `{{verification.confirmedAt}}`.
Export is blocked until this is affirmatively checked.

## IX. Signature and Date
- Signature field (optional): `{{signature.name}}`
- Date: `{{signature.date}}`

---

### Rendering rules (for the Phase 2 engine)
1. Omit any section whose source fields are entirely empty (except I, VIII, IX).
2. Never auto-address the document to a government agency; never assign a form number.
3. Never generate diagnoses, causation, service-connection, eligibility, or rating language.
4. Validate every exhibit page range against the actual page count of its source file before export.
5. Require Section VIII affirmation before enabling Word/PDF export.
