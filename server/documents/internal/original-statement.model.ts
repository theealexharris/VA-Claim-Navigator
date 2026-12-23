/**
 * INTERNAL development model — Original (claim-directed) Statement.
 *
 * This is company intellectual property, preserved in structured form. The owner
 * (Alexander M. Harris) has full access to develop, edit, and test it with SYNTHETIC
 * data. It is NOT imported by any production route and MUST NOT be wired to a public
 * endpoint, checkout, or export until the individualized-claims functions are resolved
 * (see docs/modernization/IMPLEMENTATION-REPORT.md and directive §15).
 *
 * The flag below is a guard: production code paths may assert it is false before
 * exposing any individualized-claims generation.
 */

/** Hard guard. Flipping to false requires owner authorization + documented resolution. */
export const PRODUCTION_RESTRICTED = true as const;

export type ClaimTheory = "direct" | "secondary" | "aggravation";
export type RecordsStatus = "yes" | "no" | "unknown";

/** A single claim block (primary or secondary). Individualized-claims IP — restricted. */
export interface ClaimBlock {
  index: number;
  conditionName: string;
  theory: ClaimTheory[];
  functionalLossNarrative: string;
  /** From an authoritative 38 C.F.R. Part 4 dataset — never LLM-invented (directive §9). */
  diagnosticCode?: string;
  /** User/owner-authored request; the engine does not compute eligibility. */
  requestedRating?: string;
  /** Exhibit identifiers this block references (e.g., ["A","F"]). */
  exhibitRefs: string[];
}

/** Conditional military-records logic, preserved (no invented page count). */
export interface RecordsAvailability {
  status: RecordsStatus;
  includeStatement?: boolean;
  requested?: string;
  dateRequested?: string;
  received?: string;
  stillUnavailable?: string;
  pagesReceived?: number; // only if user supplies an actual number
  userExplanation?: string;
}

/** Master Evidence Index entry (preserved format, incl. claim linkage — internal only). */
export interface MasterEvidenceEntry {
  id: string;                 // A..Z, A1..Z1, A2..Z2, ...
  title: string;              // user-confirmed
  type: string;
  sourceFilename: string;
  date?: string;
  pageStart: number;          // validated against source page count
  pageEnd: number;
  description: string;        // neutral; no evidentiary sufficiency conclusions
  correspondingClaims?: number[]; // claim linkage — internal spec only
  notes?: string;
}

/** The full original (claim-directed) statement model — restricted. */
export interface OriginalStatementDocument {
  templateId: "original-claim-directed-statement";
  version: string;
  productionRestricted: true;
  // Header / addressing (internal fidelity only; public template is agency-free)
  addressedTo?: string;
  formReference?: string;
  // Personal + service merge fields
  veteranName: string;
  phone?: string;
  email?: string;
  branch?: string;
  // Conditional records logic
  records?: RecordsAvailability;
  // Repeating claim blocks
  primaryClaims: ClaimBlock[];
  secondaryClaims?: ClaimBlock[];     // omit entirely if none
  mentalHealthProof?: boolean;        // section omitted entirely if false
  // Legal framework + conclusion (citations must be verified, never fabricated)
  legalFramework?: string;
  conclusion?: string;
  // Master Evidence Index
  masterEvidenceIndex: MasterEvidenceEntry[];
}
