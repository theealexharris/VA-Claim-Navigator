/**
 * Parser for the official 38 C.F.R. Part 4 PDF (as published by eCFR), after text
 * extraction. Produces the verified section index with VERBATIM section bodies and a
 * conservative diagnostic-code index. Nothing is invented — content is copied from the
 * official text (directive §9). No LLM (directive §7).
 *
 * Headings are taken from the document's own Table of Contents (authoritative), and a
 * body line is treated as a real section header ONLY when its heading matches the TOC —
 * this prevents mid-paragraph "§ 4.x" cross-references from being misread as headers.
 * The authoritative rating criteria live verbatim in each section's `body`.
 */

import type { RegulatorySection, DiagnosticCode, SourceRef } from "./schema";

const CURRENT_BASE = "https://www.ecfr.gov/current/title-38/part-4";
const AUTHORITY = "GPO/NARA eCFR — 38 C.F.R. Part 4" as const;

const HEADER_RE = /^\s*§\s*(4\.\d+[a-z]?)\s+(.+?)\s*$/;
const DC_RE = /^\s*([5-9]\d{3})\s+([A-Z][^\n]{2,118})$/;

const norm = (s: string) => s.toLowerCase().replace(/[.\s]+/g, " ").replace(/[—–]/g, "-").trim();
const cleanTitle = (t: string) => t.replace(/[:.\s]+$/, "").replace(/\s+/g, " ").trim();
function looksLikeDcTitle(t: string): boolean {
  const s = t.trim();
  if (s.length < 4) return false;
  if (/^(etc|and|or|see|the|of|note)\b/i.test(s)) return false;
  if (/^\w*\)/.test(s) || s.startsWith(").")) return false;
  if (!/[a-z]/.test(s.slice(1))) return false;
  return true;
}

export interface ParsedPart4 { sections: RegulatorySection[]; diagnosticCodes: DiagnosticCode[]; }

export function parsePdfText(text: string, effectiveDate: string, eCFRIssueDate: string): ParsedPart4 {
  const lines = text.split("\n");
  let bodyStart = lines.findIndex((l) => /PART 4[—-]SCHEDULE FOR RATING DISABILITIES/i.test(l));
  if (bodyStart < 0) bodyStart = Math.min(166, lines.length);

  const source = (section: string): SourceRef => ({ url: `${CURRENT_BASE}#${section}`, effectiveDate, eCFRIssueDate, authority: AUTHORITY });

  // 1) Authoritative heading map from the Table of Contents (everything before the body).
  const toc = new Map<string, string>();
  for (let i = 0; i < bodyStart; i++) {
    const m = HEADER_RE.exec(lines[i]);
    if (m && /^4\.\d+[a-z]?$/.test(m[1]) && !/^\d/.test(m[2].trim())) {
      if (!toc.has(m[1])) toc.set(m[1], cleanTitle(m[2]));
    }
  }

  // 2) Segment the body; a header is real only if its heading matches the TOC heading.
  const sectionMap = new Map<string, RegulatorySection>();
  const dcCandidates = new Map<string, { title: string; section: string; endsColon: boolean }[]>();
  let cur: { section: string; body: string[] } | null = null;

  const flush = () => {
    if (!cur) return;
    const bodyText = cur.body.join("\n").trim();
    const existing = sectionMap.get(cur.section);
    if (existing) existing.body = [existing.body, bodyText].filter(Boolean).join("\n\n") || undefined;
    else sectionMap.set(cur.section, { section: cur.section, heading: toc.get(cur.section) || "", body: bodyText || undefined, source: source(cur.section), status: "verified" });
  };

  for (let i = bodyStart + 1; i < lines.length; i++) {
    const line = lines[i];
    const h = HEADER_RE.exec(line);
    const isRealHeader = !!h && /^4\.\d+[a-z]?$/.test(h[1]) && toc.has(h[1]) && norm(h[2]).startsWith(norm(toc.get(h[1])!).slice(0, 12));
    if (isRealHeader) {
      flush();
      cur = { section: h![1], body: [] };
      continue;
    }
    if (cur) {
      cur.body.push(line);
      const d = DC_RE.exec(line);
      if (d && looksLikeDcTitle(d[2])) {
        const arr = dcCandidates.get(d[1]) || [];
        arr.push({ title: cleanTitle(d[2]), section: cur.section, endsColon: /:\s*$/.test(line) });
        dcCandidates.set(d[1], arr);
      }
    }
  }
  flush();
  const sections = Array.from(sectionMap.values());

  type Cand = { title: string; section: string; endsColon: boolean };
  const diagnosticCodes: DiagnosticCode[] = [];
  Array.from(dcCandidates.entries()).forEach(([code, cands]: [string, Cand[]]) => {
    const best = cands.sort((a: Cand, b: Cand) => (Number(b.endsColon) - Number(a.endsColon)) || (b.title.length - a.title.length))[0];
    diagnosticCodes.push({ code, title: best.title, section: best.section, ratings: [], source: source(best.section), status: "verified" });
  });
  diagnosticCodes.sort((a, b) => a.code.localeCompare(b.code));

  return { sections, diagnosticCodes };
}
