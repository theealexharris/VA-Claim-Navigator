/**
 * Structured data model for the neutral, public-facing document template:
 *   "Personal Military Service Narrative and Supporting Document Index"
 *
 * This model deliberately contains NO claim-specific legal fields (no diagnostic
 * codes, no requested ratings, no service-connection theories, no case citations).
 * It is the contract the Phase 2 DOCX/PDF rendering engine builds against.
 *
 * Privacy: SSN is never stored here. If the user opts in, only `ssnLast4` (4 chars)
 * is referenced for a masked display and is sourced from session state, not persisted.
 */

export type RecordsStatus = "yes" | "no" | "unknown";

export interface PersonalInfo {
  fullName: string;
  phone?: string;            // display format "(###) ###-####"
  email?: string;
  city?: string;
  state?: string;
  /** Optional, opt-in only. Masked display as XXX-XX-#### ; never the full SSN. */
  ssnLast4?: string;
}

export interface ServiceHistory {
  branch?: string;           // user-selected; no default branch
  component?: string;        // e.g., "Active Duty", "Reserve", "National Guard"
  startDate?: string;
  endDate?: string;
  hasDD214?: boolean;
}

export interface RecordsAvailability {
  status: RecordsStatus;
  /** Include the optional confirmed statement for yes/no. User-controlled. */
  includeStatement?: boolean;
  requested?: string;
  dateRequested?: string;
  received?: string;
  stillUnavailable?: string;
  /** Only rendered if the user supplies an actual number. Never auto-filled. */
  pagesReceived?: number;
  userExplanation?: string;
}

export type ExhibitDocType =
  | "service-documentation"
  | "medical-record"
  | "correspondence"
  | "photograph"
  | "other";

export interface ExhibitEntry {
  /** Sequential identifier: A..Z, then A1..Z1, A2..Z2, ... (see exhibit engine). */
  id: string;
  title: string;              // user-confirmed
  type: ExhibitDocType;
  sourceFilename: string;
  date?: string;              // only if the user supplies it
  pageStart: number;          // 1-indexed; validated against source page count
  pageEnd: number;            // >= pageStart and <= source page count
  description: string;        // neutral, user-confirmed; no evidentiary conclusions
  notes?: string;             // optional, user-authored
}

export interface FreeTextSection {
  body: string;               // rendered verbatim; no system-inserted language
}

export interface Verification {
  statement: string;          // user-confirmed acknowledgment
  confirmed: boolean;         // export blocked until true
  confirmedAt?: string;
}

export interface Signature {
  name?: string;              // optional signature field
  date?: string;
}

/** The complete, de-identified document instance consumed by the renderer. */
export interface PersonalNarrativeDocument {
  templateId: "public-personal-military-service-narrative";
  version: string;
  personal: PersonalInfo;             // Section I
  service: ServiceHistory;            // Section II
  experiences?: FreeTextSection;      // Section III
  records?: RecordsAvailability;      // Section IV (conditional)
  observations?: FreeTextSection;     // Section V
  additional?: FreeTextSection;       // Section VI
  exhibits: ExhibitEntry[];           // Section VII
  verification: Verification;         // Section VIII
  signature?: Signature;              // Section IX
}

/**
 * Validation contract the engine must enforce before export (Phase 2):
 *  - verification.confirmed === true
 *  - every exhibit pageStart >= 1, pageEnd >= pageStart, pageEnd <= sourcePageCount(file)
 *  - no section may contain diagnosis/causation/service-connection/rating language
 *  - document is never addressed to a government agency and carries no form number
 */
export interface ExportPreconditionResult {
  ok: boolean;
  errors: string[];
}
