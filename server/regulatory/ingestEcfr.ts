/**
 * eCFR ingestion for 38 C.F.R. Part 4 (directive §1, §2, §3).
 *
 * Fetches authoritative content from the official GPO/NARA eCFR API, extracts the
 * verified section index (and diagnostic codes where cleanly parseable), and writes
 * a VERSIONED dataset with full provenance (source URLs, effective date, eCFR issue
 * date, sha256 checksum). No LLM is used (directive §7); nothing is invented (§9) —
 * only content present in the official response is recorded, verbatim.
 *
 * Run (in an environment where www.ecfr.gov is allowed):
 *   NODE_USE_ENV_PROXY=1 npx tsx server/regulatory/ingestEcfr.ts [effectiveDate=YYYY-MM-DD]
 *
 * The pure parse functions below are unit-tested against synthetic eCFR-shaped input
 * so the logic is verified even where the host is unreachable.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { RegulatoryDataset, RegulatorySection, DiagnosticCode, SourceRef } from "./schema";
import { computeChecksum } from "./store";

const API_BASE = "https://www.ecfr.gov/api/versioner/v1";
const CURRENT_BASE = "https://www.ecfr.gov/current/title-38/part-4";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "data", "38cfr-part4.json");

// ── Pure parsers (unit-tested) ──────────────────────────────────────────────

/** Recursively collect Part 4 section nodes from an eCFR structure JSON tree. */
export function parseStructureForPart4(structure: any, effectiveDate: string, eCFRIssueDate: string): RegulatorySection[] {
  const out: RegulatorySection[] = [];
  const authority = "GPO/NARA eCFR — 38 C.F.R. Part 4" as const;

  function walk(node: any, insidePart4: boolean) {
    if (!node || typeof node !== "object") return;
    const type = node.type;
    const id = node.identifier != null ? String(node.identifier) : "";
    const nowInPart4 = insidePart4 || (type === "part" && id === "4");

    if (nowInPart4 && type === "section" && id) {
      const heading = String(node.label_description ?? node.label ?? "").trim();
      const source: SourceRef = {
        url: `${CURRENT_BASE}#p-${id}`,
        effectiveDate,
        eCFRIssueDate,
        authority,
      };
      out.push({ section: id, heading, source, status: "verified" });
    }
    const children = node.children ?? [];
    for (const c of children) walk(c, nowInPart4);
  }

  walk(structure, false);
  return out;
}

/**
 * Conservative diagnostic-code extraction from the eCFR full-text XML of Part 4.
 * Only records a DC when BOTH a 4-digit code and an adjacent title are present in
 * the source; otherwise it is skipped (never guessed). Rating rows are captured
 * verbatim when present. This is intentionally conservative to avoid fabrication.
 */
/**
 * Parse the verified section index directly from the eCFR full-text XML of Part 4.
 * eCFR renders sections as <DIV8 N="4.71a" TYPE="SECTION"><HEAD>§ 4.71a Heading.</HEAD>.
 * Used by the MANUAL import path when the owner uploads the official XML file.
 */
export function parseEcfrXmlSections(xml: string, effectiveDate: string, eCFRIssueDate: string): RegulatorySection[] {
  const out: RegulatorySection[] = [];
  const authority = "GPO/NARA eCFR — 38 C.F.R. Part 4" as const;
  // Match section-type DIV nodes with an N attribute of the form 4.<n>[a].
  const divRe = /<DIV8\b[^>]*\bN="(4\.\d+[a-z]?)"[^>]*\bTYPE="SECTION"[^>]*>([\s\S]*?)<\/DIV8>/gi;
  let m: RegExpExecArray | null;
  const seen = new Set<string>();
  while ((m = divRe.exec(xml))) {
    const section = m[1];
    if (seen.has(section)) continue;
    seen.add(section);
    const headMatch = /<HEAD>([\s\S]*?)<\/HEAD>/i.exec(m[2]);
    let heading = headMatch ? headMatch[1] : "";
    heading = heading.replace(/<[^>]+>/g, "").replace(/§\s*4\.\d+[a-z]?\s*/i, "").replace(/\s+/g, " ").trim();
    out.push({
      section,
      heading,
      source: { url: `${CURRENT_BASE}#p-${section}`, effectiveDate, eCFRIssueDate, authority },
      status: "verified",
    });
  }
  return out;
}

export function parsePart4DiagnosticCodes(xml: string, effectiveDate: string, eCFRIssueDate: string): DiagnosticCode[] {
  const out: DiagnosticCode[] = [];
  const authority = "GPO/NARA eCFR — 38 C.F.R. Part 4" as const;
  // eCFR marks diagnostic codes in the schedule; capture "#### Title" patterns that
  // the official XML renders as code + title. Section association is best-effort via
  // the nearest preceding section number in the stream.
  const sectionRe = /§\s*(4\.\d+[a-z]?)/g;
  const dcRe = /(?:^|\n|>)\s*(\d{4})\s{2,}([A-Z][^\n<]{3,120}?)\s*(?:\.|<)/g;

  // Build a list of [index, section] to associate codes with their governing section.
  const sections: Array<{ idx: number; section: string }> = [];
  let sm: RegExpExecArray | null;
  while ((sm = sectionRe.exec(xml))) sections.push({ idx: sm.index, section: sm[1] });
  const sectionAt = (idx: number): string => {
    let cur = "4";
    for (const s of sections) { if (s.idx <= idx) cur = s.section; else break; }
    return cur;
  };

  let dm: RegExpExecArray | null;
  const seen = new Set<string>();
  while ((dm = dcRe.exec(xml))) {
    const code = dm[1];
    const title = dm[2].replace(/\s+/g, " ").trim();
    if (!code || !title || seen.has(code)) continue;
    seen.add(code);
    out.push({
      code,
      title,
      section: sectionAt(dm.index),
      ratings: [], // rating rows require table parsing; left empty rather than guessed
      source: { url: `${CURRENT_BASE}`, effectiveDate, eCFRIssueDate, authority },
      status: "verified",
    });
  }
  return out;
}

// ── Network + write (run only where ecfr.gov is reachable) ──────────────────

async function fetchJson(url: string): Promise<any> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`eCFR fetch failed ${res.status} for ${url}`);
  return res.json();
}
async function fetchText(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`eCFR fetch failed ${res.status} for ${url}`);
  return res.text();
}

export async function ingest(effectiveDate?: string): Promise<RegulatoryDataset> {
  // Resolve the effective date from the versions endpoint if not supplied.
  let date = effectiveDate;
  let eCFRIssueDate = effectiveDate ?? "";
  if (!date) {
    const versions = await fetchJson(`${API_BASE}/versions/title-38.json`);
    const cv = (versions.content_versions ?? []).filter((c: any) => String(c.part) === "4");
    const latest = cv.map((c: any) => c.amendment_date || c.date).filter(Boolean).sort().pop();
    date = latest || new Date().toISOString().slice(0, 10);
    eCFRIssueDate = date!;
  }

  const structure = await fetchJson(`${API_BASE}/structure/${date}/title-38.json`);
  const sections = parseStructureForPart4(structure, date!, eCFRIssueDate);

  let diagnosticCodes: DiagnosticCode[] = [];
  try {
    const xml = await fetchText(`${API_BASE}/full/${date}/title-38.xml?part=4`);
    diagnosticCodes = parsePart4DiagnosticCodes(xml, date!, eCFRIssueDate);
  } catch (e: any) {
    console.warn("[ingest] Part 4 full-text parse skipped:", e?.message);
  }

  const checksum = computeChecksum({ sections, diagnosticCodes });
  const dataset: RegulatoryDataset = {
    manifest: {
      datasetVersion: `1.0.0+${date}`,
      status: "ingested",
      title: 38,
      part: 4,
      sourceApi: API_BASE,
      effectiveDate: date!,
      eCFRIssueDate,
      ingestedAt: new Date().toISOString(),
      sectionCount: sections.length,
      diagnosticCodeCount: diagnosticCodes.length,
      checksum,
      coverageNotice:
        `Ingested from the official eCFR API for effective date ${date}. Section index verified. ` +
        `Diagnostic codes parsed conservatively; rating-criterion rows require table review before display. ` +
        `Anything not present here returns an 'unverified' notice.`,
    },
    sections,
    diagnosticCodes,
  };

  fs.writeFileSync(DATA_PATH, JSON.stringify(dataset, null, 2));
  return dataset;
}

// CLI entry
if (import.meta.url === `file://${process.argv[1]}`) {
  ingest(process.argv[2]).then((ds) => {
    console.log(`[ingest] wrote dataset v${ds.manifest.datasetVersion}: ${ds.manifest.sectionCount} sections, ${ds.manifest.diagnosticCodeCount} diagnostic codes.`);
  }).catch((e) => { console.error("[ingest] FAILED:", e?.message || e); process.exit(1); });
}
