/**
 * PDF rendering engine for the neutral public template, using pdf-lib (an existing
 * dependency — no third-party cloud converter, directive §13).
 *
 * pdf-lib is low-level, so this module implements its own text wrapping, automatic
 * pagination, and page numbering. It renders the SAME neutral content as the DOCX
 * engine and enforces the SAME export preconditions. No claim-specific legal analysis.
 */

import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { PersonalNarrativeDocument, ExhibitEntry } from "./narrative.model";
import { validateForExport, type SourcePageCounts } from "./narrativeRenderer";

// US Letter in points (72pt/inch).
const PAGE_W = 612;
const PAGE_H = 792;
const MARGIN = 72; // 1 inch
const CONTENT_W = PAGE_W - MARGIN * 2;
const BODY_SIZE = 11;
const HEAD_SIZE = 13;
const TITLE_SIZE = 15;
const LINE_GAP = 4;

type Block =
  | { kind: "title"; text: string }
  | { kind: "heading"; text: string }
  | { kind: "label"; label: string; value: string }
  | { kind: "body"; text: string }
  | { kind: "exhibitTitle"; text: string }
  | { kind: "space"; h: number };

function wrap(text: string, font: PDFFont, size: number, maxW: number): string[] {
  const out: string[] = [];
  for (const rawLine of String(text).split("\n")) {
    const words = rawLine.split(/\s+/).filter(Boolean);
    if (words.length === 0) { out.push(""); continue; }
    let line = "";
    for (const w of words) {
      const trial = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(trial, size) > maxW && line) {
        out.push(line);
        line = w;
      } else {
        line = trial;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

function buildBlocks(doc: PersonalNarrativeDocument): Block[] {
  const b: Block[] = [{ kind: "title", text: "PERSONAL MILITARY SERVICE NARRATIVE AND SUPPORTING DOCUMENT INDEX" }, { kind: "space", h: 8 }];
  const label = (l: string, v?: string) => { if (v && v.trim()) b.push({ kind: "label", label: l, value: v }); };

  b.push({ kind: "heading", text: "I. Personal Information" });
  label("Full name", doc.personal.fullName);
  label("Phone", doc.personal.phone);
  label("Email", doc.personal.email);
  if (doc.personal.city || doc.personal.state) label("Location", [doc.personal.city, doc.personal.state].filter(Boolean).join(", "));
  if (doc.personal.ssnLast4) label("SSN (masked)", `XXX-XX-${doc.personal.ssnLast4}`);

  b.push({ kind: "heading", text: "II. Military Service History" });
  label("Branch of service", doc.service.branch);
  label("Component", doc.service.component);
  if (doc.service.startDate || doc.service.endDate) label("Service dates", [doc.service.startDate, doc.service.endDate].filter(Boolean).join("–"));
  if (doc.service.hasDD214) label("Separation document", "DD-214 available");

  if (doc.experiences?.body?.trim()) {
    b.push({ kind: "heading", text: "III. Personal Experiences and Background" });
    b.push({ kind: "body", text: doc.experiences.body });
  }

  const r = doc.records;
  if (r) {
    const parts: Block[] = [];
    if (r.status === "yes" && r.includeStatement) parts.push({ kind: "body", text: "I have received the records I intended to obtain in connection with organizing my personal information." });
    else if (r.status === "no" && r.includeStatement) parts.push({ kind: "body", text: "Some of the records I requested remain unavailable to me at this time." });
    else if (r.status === "unknown") parts.push({ kind: "body", text: "I cannot confirm whether my records are complete." });
    const detail = (l: string, v?: string) => { if (v && v.trim()) parts.push({ kind: "label", label: l, value: v }); };
    detail("Records requested", r.requested);
    detail("Date of request", r.dateRequested);
    detail("Records received", r.received);
    detail("Records still unavailable", r.stillUnavailable);
    if (typeof r.pagesReceived === "number") detail("Pages received", String(r.pagesReceived));
    detail("Additional explanation", r.userExplanation);
    if (parts.length) {
      b.push({ kind: "heading", text: "IV. Availability of Personal Records" });
      b.push(...parts);
    }
  }

  if (doc.observations?.body?.trim()) {
    b.push({ kind: "heading", text: "V. User-Provided Personal Observations" });
    b.push({ kind: "body", text: doc.observations.body });
  }
  if (doc.additional?.body?.trim()) {
    b.push({ kind: "heading", text: "VI. User-Provided Additional Information" });
    b.push({ kind: "body", text: doc.additional.body });
  }

  b.push({ kind: "heading", text: "VII. Personal Document Index" });
  if (doc.exhibits?.length) {
    doc.exhibits.forEach((ex: ExhibitEntry) => {
      b.push({ kind: "exhibitTitle", text: `EXHIBIT ${ex.id} — ${ex.title}` });
      label("Document type", ex.type);
      label("Source file", ex.sourceFilename);
      if (ex.date) label("Document date", ex.date);
      label("Document location", `Pages ${ex.pageStart}–${ex.pageEnd}`);
      label("Description", ex.description);
      if (ex.notes) label("Notes", ex.notes);
      b.push({ kind: "space", h: 4 });
    });
  } else {
    b.push({ kind: "body", text: "No documents have been indexed." });
  }

  b.push({ kind: "heading", text: "VIII. User Review and Verification" });
  b.push({ kind: "body", text: doc.verification.statement });
  if (doc.verification.confirmedAt) label("Confirmed", doc.verification.confirmedAt);

  b.push({ kind: "heading", text: "IX. Signature and Date" });
  label("Signature", doc.signature?.name || "____________________________");
  label("Date", doc.signature?.date || "____________");

  return b;
}

export async function renderNarrativePdf(
  doc: PersonalNarrativeDocument,
  opts: { pageCounts?: SourcePageCounts; skipValidation?: boolean } = {},
): Promise<Buffer> {
  if (!opts.skipValidation) {
    const check = validateForExport(doc, opts.pageCounts ?? {});
    if (!check.ok) throw new Error("Document failed export preconditions:\n- " + check.errors.join("\n- "));
  }

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  const pages: PDFPage[] = [];
  let page = pdf.addPage([PAGE_W, PAGE_H]); pages.push(page);
  let y = PAGE_H - MARGIN;

  const ensure = (needed: number) => {
    if (y - needed < MARGIN + 24) { // leave room for footer
      page = pdf.addPage([PAGE_W, PAGE_H]); pages.push(page);
      y = PAGE_H - MARGIN;
    }
  };
  const drawLines = (lines: string[], f: PDFFont, size: number, indent = 0) => {
    for (const ln of lines) {
      ensure(size + LINE_GAP);
      page.drawText(ln, { x: MARGIN + indent, y: y - size, size, font: f, color: rgb(0.1, 0.12, 0.17) });
      y -= size + LINE_GAP;
    }
  };

  for (const blk of buildBlocks(doc)) {
    if (blk.kind === "space") { ensure(blk.h); y -= blk.h; continue; }
    if (blk.kind === "title") { y -= 4; drawLines(wrap(blk.text, bold, TITLE_SIZE, CONTENT_W), bold, TITLE_SIZE); y -= 6; continue; }
    if (blk.kind === "heading") { y -= 6; drawLines(wrap(blk.text, bold, HEAD_SIZE, CONTENT_W), bold, HEAD_SIZE); y -= 2; continue; }
    if (blk.kind === "exhibitTitle") { y -= 2; drawLines(wrap(blk.text, bold, BODY_SIZE, CONTENT_W), bold, BODY_SIZE); continue; }
    if (blk.kind === "body") { drawLines(wrap(blk.text, font, BODY_SIZE, CONTENT_W), font, BODY_SIZE); continue; }
    if (blk.kind === "label") {
      const text = `${blk.label}: ${blk.value}`;
      drawLines(wrap(text, font, BODY_SIZE, CONTENT_W), font, BODY_SIZE);
      continue;
    }
  }

  // Footer page numbers
  const total = pages.length;
  pages.forEach((p, i) => {
    const label = `Page ${i + 1} of ${total}`;
    const w = font.widthOfTextAtSize(label, 9);
    p.drawText(label, { x: (PAGE_W - w) / 2, y: MARGIN - 28, size: 9, font, color: rgb(0.4, 0.4, 0.45) });
  });

  const bytes = await pdf.save();
  return Buffer.from(bytes);
}
