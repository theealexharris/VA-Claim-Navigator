/**
 * DOCX rendering engine for the neutral public template:
 *   "Personal Military Service Narrative and Supporting Document Index"
 *
 * Phase 2 engine, Phase 1 model (server/documents/narrative.model.ts).
 *
 * Design rules (directive §10, §12, §13):
 *  - Formatting is SEPARATE from claim-specific legal analysis. This engine renders
 *    only user-authored, neutral content. It never inserts diagnoses, causation,
 *    service-connection theories, diagnostic codes, ratings, or case citations.
 *  - US Letter, consistent margins, numbered section headings, 11pt body, page numbers,
 *    clean exhibit index, optional signature, no unresolved placeholders.
 *  - Export is blocked until the user affirms Section VIII and every exhibit page range
 *    validates against the actual page count of its source file.
 */

import {
  Document,
  Packer,
  Paragraph,
  TextRun,
  HeadingLevel,
  AlignmentType,
  PageNumber,
  Footer,
  Table,
  TableRow,
  TableCell,
  WidthType,
  BorderStyle,
} from "docx";
import type { PersonalNarrativeDocument, ExhibitEntry, ExportPreconditionResult } from "./narrative.model";

/** US Letter in twips (1/1440 inch). */
const PAGE = { width: 12240, height: 15840 };
const MARGIN = { top: 1440, bottom: 1440, left: 1440, right: 1440 }; // 1 inch

/** Map of sourceFilename -> actual page count, supplied by the caller (e.g. from pdf-parse). */
export type SourcePageCounts = Record<string, number>;

/**
 * Validate export preconditions. Returns ok=false with human-readable errors when the
 * document may not be exported yet. Page-range validation is enforced only for files
 * whose page count is known; unknown files are reported so the caller can resolve them.
 */
export function validateForExport(
  doc: PersonalNarrativeDocument,
  pageCounts: SourcePageCounts = {},
): ExportPreconditionResult {
  const errors: string[] = [];

  if (!doc.verification?.confirmed) {
    errors.push("Section VIII: user must review and confirm before export.");
  }
  if (!doc.personal?.fullName?.trim()) {
    errors.push("Section I: full name is required.");
  }

  doc.exhibits?.forEach((ex) => {
    if (!(ex.pageStart >= 1)) errors.push(`Exhibit ${ex.id}: page start must be >= 1.`);
    if (!(ex.pageEnd >= ex.pageStart)) errors.push(`Exhibit ${ex.id}: page end must be >= page start.`);
    const known = pageCounts[ex.sourceFilename];
    if (typeof known === "number") {
      if (ex.pageEnd > known) {
        errors.push(`Exhibit ${ex.id}: page range ${ex.pageStart}-${ex.pageEnd} exceeds source "${ex.sourceFilename}" (${known} pages).`);
      }
    } else {
      errors.push(`Exhibit ${ex.id}: page count for "${ex.sourceFilename}" is unknown; cannot validate range.`);
    }
  });

  return { ok: errors.length === 0, errors };
}

// ── Small formatting helpers ────────────────────────────────────────────────
function sectionHeading(numeral: string, title: string): Paragraph {
  return new Paragraph({
    heading: HeadingLevel.HEADING_2,
    spacing: { before: 240, after: 120 },
    children: [new TextRun({ text: `${numeral}. ${title}`, bold: true })],
  });
}

function body(text: string): Paragraph {
  return new Paragraph({
    spacing: { after: 120, line: 276 },
    children: [new TextRun({ text, size: 22 })], // 11pt (half-points)
  });
}

function labelValue(label: string, value?: string): Paragraph | null {
  if (!value || !value.trim()) return null;
  return new Paragraph({
    spacing: { after: 60 },
    children: [new TextRun({ text: `${label}: `, bold: true, size: 22 }), new TextRun({ text: value, size: 22 })],
  });
}

function recordsStatement(doc: PersonalNarrativeDocument): Paragraph[] {
  const r = doc.records;
  if (!r) return [];
  const out: Paragraph[] = [];
  if (r.status === "yes" && r.includeStatement) {
    out.push(body("I have received the records I intended to obtain in connection with organizing my personal information."));
  } else if (r.status === "no" && r.includeStatement) {
    out.push(body("Some of the records I requested remain unavailable to me at this time."));
  } else if (r.status === "unknown") {
    out.push(body("I cannot confirm whether my records are complete."));
  }
  // Optional detail fields — only rendered when supplied. Never auto-filled; no page count invented.
  [
    labelValue("Records requested", r.requested),
    labelValue("Date of request", r.dateRequested),
    labelValue("Records received", r.received),
    labelValue("Records still unavailable", r.stillUnavailable),
    typeof r.pagesReceived === "number" ? labelValue("Pages received", String(r.pagesReceived)) : null,
    labelValue("Additional explanation", r.userExplanation),
  ].forEach((p) => p && out.push(p));
  return out;
}

function exhibitParagraphs(ex: ExhibitEntry): Paragraph[] {
  const lines: Paragraph[] = [
    new Paragraph({
      spacing: { before: 120, after: 40 },
      children: [new TextRun({ text: `EXHIBIT ${ex.id} — ${ex.title}`, bold: true, size: 22 })],
    }),
    labelValue("Document type", ex.type)!,
    labelValue("Source file", ex.sourceFilename)!,
  ];
  const d = labelValue("Document date", ex.date);
  if (d) lines.push(d);
  lines.push(labelValue("Document location", `Pages ${ex.pageStart}–${ex.pageEnd}`)!);
  lines.push(labelValue("Description", ex.description)!);
  const n = labelValue("Notes", ex.notes);
  if (n) lines.push(n);
  return lines;
}

/**
 * Render the document to a DOCX Buffer. Throws if export preconditions are not met,
 * unless `opts.skipValidation` is set (used only for internal synthetic test rendering).
 */
export async function renderNarrativeDocx(
  doc: PersonalNarrativeDocument,
  opts: { pageCounts?: SourcePageCounts; skipValidation?: boolean } = {},
): Promise<Buffer> {
  if (!opts.skipValidation) {
    const check = validateForExport(doc, opts.pageCounts ?? {});
    if (!check.ok) {
      throw new Error("Document failed export preconditions:\n- " + check.errors.join("\n- "));
    }
  }

  const children: Paragraph[] = [];

  // Document heading (neutral — never addressed to an agency, no form number)
  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 240 },
      children: [new TextRun({ text: "PERSONAL MILITARY SERVICE NARRATIVE AND SUPPORTING DOCUMENT INDEX", bold: true, size: 26 })],
    }),
  );

  // I. Personal Information
  children.push(sectionHeading("I", "Personal Information"));
  [
    labelValue("Full name", doc.personal.fullName),
    labelValue("Phone", doc.personal.phone),
    labelValue("Email", doc.personal.email),
    doc.personal.city || doc.personal.state ? labelValue("Location", [doc.personal.city, doc.personal.state].filter(Boolean).join(", ")) : null,
    doc.personal.ssnLast4 ? labelValue("SSN (masked)", `XXX-XX-${doc.personal.ssnLast4}`) : null,
  ].forEach((p) => p && children.push(p));

  // II. Military Service History
  children.push(sectionHeading("II", "Military Service History"));
  [
    labelValue("Branch of service", doc.service.branch),
    labelValue("Component", doc.service.component),
    doc.service.startDate || doc.service.endDate ? labelValue("Service dates", [doc.service.startDate, doc.service.endDate].filter(Boolean).join("–")) : null,
    doc.service.hasDD214 ? labelValue("Separation document", "DD-214 available") : null,
  ].forEach((p) => p && children.push(p));

  // III. Personal Experiences and Background (omit if empty)
  if (doc.experiences?.body?.trim()) {
    children.push(sectionHeading("III", "Personal Experiences and Background"));
    children.push(body(doc.experiences.body));
  }

  // IV. Availability of Personal Records (conditional)
  const recordParas = recordsStatement(doc);
  if (recordParas.length) {
    children.push(sectionHeading("IV", "Availability of Personal Records"));
    recordParas.forEach((p) => children.push(p));
  }

  // V. User-Provided Personal Observations (omit if empty)
  if (doc.observations?.body?.trim()) {
    children.push(sectionHeading("V", "User-Provided Personal Observations"));
    children.push(body(doc.observations.body));
  }

  // VI. User-Provided Additional Information (omit if empty)
  if (doc.additional?.body?.trim()) {
    children.push(sectionHeading("VI", "User-Provided Additional Information"));
    children.push(body(doc.additional.body));
  }

  // VII. Personal Document Index
  children.push(sectionHeading("VII", "Personal Document Index"));
  if (doc.exhibits?.length) {
    doc.exhibits.forEach((ex) => exhibitParagraphs(ex).forEach((p) => children.push(p)));
  } else {
    children.push(body("No documents have been indexed."));
  }

  // VIII. User Review and Verification
  children.push(sectionHeading("VIII", "User Review and Verification"));
  children.push(body(doc.verification.statement));
  if (doc.verification.confirmedAt) {
    const c = labelValue("Confirmed", doc.verification.confirmedAt);
    if (c) children.push(c);
  }

  // IX. Signature and Date
  children.push(sectionHeading("IX", "Signature and Date"));
  children.push(labelValue("Signature", doc.signature?.name || "____________________________")!);
  children.push(labelValue("Date", doc.signature?.date || "____________")!);

  const document = new Document({
    creator: "VA Claim Navigator",
    title: "Personal Military Service Narrative and Supporting Document Index",
    sections: [
      {
        properties: { page: { size: { width: PAGE.width, height: PAGE.height }, margin: MARGIN } },
        footers: {
          default: new Footer({
            children: [
              new Paragraph({
                alignment: AlignmentType.CENTER,
                children: [new TextRun({ children: ["Page ", PageNumber.CURRENT, " of ", PageNumber.TOTAL_PAGES], size: 18 })],
              }),
            ],
          }),
        },
        children,
      },
    ],
  });

  return Packer.toBuffer(document);
}
