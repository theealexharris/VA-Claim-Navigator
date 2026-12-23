/**
 * Authoritative 38 C.F.R. Part 4 regulatory dataset — schema (directive §9).
 *
 * Integrity rules:
 *  - Every entry MUST carry a verifiable `source` (official eCFR URL) and the
 *    `effectiveDate` / `eCFRIssueDate` it was ingested from.
 *  - Nothing is ever invented. Unknown lookups return an explicit "unverified"
 *    notice — never a guessed code or citation.
 *  - The dataset is versioned; updates go through the ingestion pipeline, not by hand.
 */

export type VerificationStatus = "verified" | "unverified" | "pending-ingestion";

/** Provenance attached to every ingested record. */
export interface SourceRef {
  /** Official eCFR API/page URL this record was ingested from. */
  url: string;
  /** Regulatory effective date (YYYY-MM-DD) the content reflects. */
  effectiveDate: string;
  /** eCFR issue/amendment date the ingestion snapshot used. */
  eCFRIssueDate: string;
  /** Agency / publisher label. */
  authority: "GPO/NARA eCFR — 38 C.F.R. Part 4";
}

/** A section of 38 C.F.R. Part 4 (e.g., § 4.71a). */
export interface RegulatorySection {
  section: string;        // "4.71a"
  heading: string;        // official heading, verbatim
  body?: string;          // optional full text, verbatim
  source: SourceRef;
  status: VerificationStatus;
}

/** A single rating criterion row (percentage + verbatim criterion text). */
export interface RatingCriterion {
  percent: number;        // e.g., 10, 30, 50, 100
  criteria: string;       // verbatim criterion text
}

/** A diagnostic code within the rating schedule (e.g., DC 5003). */
export interface DiagnosticCode {
  code: string;           // "5003"
  title: string;          // verbatim DC title
  section: string;        // governing section, e.g., "4.71a"
  ratings: RatingCriterion[];
  source: SourceRef;
  status: VerificationStatus;
}

/** Version/provenance manifest for the whole dataset (directive §3 version control). */
export interface DatasetManifest {
  datasetVersion: string;          // semantic version of this dataset build
  status: "pending-ingestion" | "ingested";
  title: 38;
  part: 4;
  sourceApi: string;               // base eCFR API used by the ingestion script
  effectiveDate: string | null;    // regulatory effective date snapshot
  eCFRIssueDate: string | null;    // eCFR amendment/issue date snapshot
  ingestedAt: string | null;       // ISO timestamp of ingestion run
  sectionCount: number;
  diagnosticCodeCount: number;
  checksum: string | null;         // sha256 of the data payload
  coverageNotice: string;          // human-readable coverage/verification notice
}

/** The complete dataset payload loaded at runtime. */
export interface RegulatoryDataset {
  manifest: DatasetManifest;
  sections: RegulatorySection[];
  diagnosticCodes: DiagnosticCode[];
}

/** Result of a reference lookup — verified entry OR an explicit unverified notice. */
export interface ReferenceResult<T> {
  found: boolean;
  verified: boolean;
  data?: T;
  /** Shown to users whenever content is not verified against official sources (§9). */
  notice?: string;
}

export const UNVERIFIED_NOTICE =
  "This regulatory reference has not been verified against the official eCFR source in this build. " +
  "Do not rely on it as current. Consult the official 38 C.F.R. Part 4 at https://www.ecfr.gov/current/title-38/part-4.";
