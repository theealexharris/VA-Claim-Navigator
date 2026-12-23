/**
 * Manual import of authoritative 38 C.F.R. Part 4 data from a locally-uploaded
 * official file (directive items 2, 3, 7). Keeps the automatic eCFR ingestion path
 * intact; this adds a file-based path for when the owner downloads the official data
 * from www.ecfr.gov and provides it to the project.
 *
 * Accepts:
 *   - eCFR full-text XML (recommended):  .../full/<date>/title-38.xml?part=4
 *   - eCFR structure JSON (section index): .../structure/<date>/title-38.json
 *
 * CLI:
 *   npx tsx server/regulatory/importLocal.ts <file.xml|file.json> --date=YYYY-MM-DD [--issue=YYYY-MM-DD]
 *
 * Guarantee (directive §8): the dataset is written as "ingested/verified" ONLY when
 * validation passes and authoritative content is present. On failure, the existing
 * dataset is left unchanged.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { RegulatoryDataset, DatasetManifest, RegulatorySection, DiagnosticCode } from "./schema";
import { execFileSync } from "node:child_process";
import { parseStructureForPart4, parseEcfrXmlSections, parsePart4DiagnosticCodes } from "./ingestEcfr";
import { parsePdfText } from "./pdfParser";
import { validateDataset, type ValidationResult } from "./validate";
import { computeChecksum, loadDataset } from "./store";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "data", "38cfr-part4.json");
const HISTORY_PATH = path.join(__dirname, "data", "version-history.json");
const API_BASE = "https://www.ecfr.gov/api/versioner/v1";

export interface ImportInput {
  content: string;                 // file contents (XML or JSON)
  filenameHint?: string;           // to help detect format
  effectiveDate: string;           // YYYY-MM-DD (regulatory effective date)
  eCFRIssueDate?: string;          // defaults to effectiveDate
  method?: "manual" | "auto";
}
export interface ImportOutput {
  ok: boolean;
  validation: ValidationResult;
  manifest?: DatasetManifest;
  message: string;
}

function detectFormat(content: string, hint = ""): "xml" | "structure-json" | "unknown" {
  const t = content.trimStart();
  if (t.startsWith("<")) return "xml";
  if (t.startsWith("{") || t.startsWith("[")) return "structure-json";
  if (/\.xml$/i.test(hint)) return "xml";
  if (/\.json$/i.test(hint)) return "structure-json";
  return "unknown";
}

/** Append a manifest snapshot to the version-history ledger (preserve history, §6). */
function appendHistory(manifest: DatasetManifest, method: "manual" | "auto") {
  let history: any[] = [];
  try { if (fs.existsSync(HISTORY_PATH)) history = JSON.parse(fs.readFileSync(HISTORY_PATH, "utf8")); } catch { history = []; }
  history.push({ ...manifest, importMethod: method, recordedAt: new Date().toISOString() });
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(history, null, 2));
}

/** Build + validate a dataset from official content, and write it only if valid. */
export function importFromContent(input: ImportInput): ImportOutput {
  const effectiveDate = input.effectiveDate;
  const eCFRIssueDate = input.eCFRIssueDate || effectiveDate;
  const method = input.method || "manual";
  const fmt = detectFormat(input.content, input.filenameHint);

  let sections: RegulatorySection[] = [];
  let diagnosticCodes: DiagnosticCode[] = [];

  if (fmt === "xml") {
    sections = parseEcfrXmlSections(input.content, effectiveDate, eCFRIssueDate);
    diagnosticCodes = parsePart4DiagnosticCodes(input.content, effectiveDate, eCFRIssueDate);
  } else if (fmt === "structure-json") {
    const json = JSON.parse(input.content);
    // Accept either the raw structure tree or an object containing it.
    const tree = json.children ? json : (json.structure || json);
    sections = parseStructureForPart4(tree, effectiveDate, eCFRIssueDate);
  } else {
    return { ok: false, validation: { ok: false, errors: ["Unrecognized file format (expected eCFR XML or structure JSON)."], warnings: [], stats: { sections: 0, diagnosticCodes: 0, checksum: "" } }, message: "Unrecognized file format." };
  }

  const checksum = computeChecksum({ sections, diagnosticCodes });
  const dataset: RegulatoryDataset = {
    manifest: {
      datasetVersion: `1.0.0+${effectiveDate}`,
      status: "ingested",
      title: 38, part: 4,
      sourceApi: API_BASE,
      effectiveDate,
      eCFRIssueDate,
      ingestedAt: new Date().toISOString(),
      sectionCount: sections.length,
      diagnosticCodeCount: diagnosticCodes.length,
      checksum,
      coverageNotice: `Imported (${method}) from official eCFR content for effective date ${effectiveDate}. Section index verified; diagnostic codes parsed conservatively.`,
    },
    sections, diagnosticCodes,
  };

  const validation = validateDataset(dataset);
  if (!validation.ok) {
    // Directive §8: do NOT mark verified / do NOT overwrite on validation failure.
    return { ok: false, validation, message: "Validation failed — dataset NOT written. Confirm you uploaded the full, official Part 4 file." };
  }

  fs.writeFileSync(DATA_PATH, JSON.stringify(dataset, null, 2));
  appendHistory(dataset.manifest, method);
  try { loadDataset(true); } catch {}
  return { ok: true, validation, manifest: dataset.manifest, message: `Imported ${sections.length} sections and ${diagnosticCodes.length} diagnostic codes (effective ${effectiveDate}).` };
}

/** Build + validate + write a dataset from already-parsed records (shared by all paths). */
function writeParsed(
  sections: RegulatorySection[], diagnosticCodes: DiagnosticCode[],
  effectiveDate: string, eCFRIssueDate: string, method: "manual" | "auto", coverageNotice: string,
): ImportOutput {
  const checksum = computeChecksum({ sections, diagnosticCodes });
  const dataset: RegulatoryDataset = {
    manifest: {
      datasetVersion: `1.0.0+${effectiveDate}`, status: "ingested", title: 38, part: 4,
      sourceApi: API_BASE, effectiveDate, eCFRIssueDate, ingestedAt: new Date().toISOString(),
      sectionCount: sections.length, diagnosticCodeCount: diagnosticCodes.length, checksum, coverageNotice,
    },
    sections, diagnosticCodes,
  };
  const validation = validateDataset(dataset);
  if (!validation.ok) return { ok: false, validation, message: "Validation failed — dataset NOT written. Confirm the uploaded file is the full, official Part 4." };
  fs.writeFileSync(DATA_PATH, JSON.stringify(dataset, null, 2));
  appendHistory(dataset.manifest, method);
  try { loadDataset(true); } catch {}
  return { ok: true, validation, manifest: dataset.manifest, message: `Imported ${sections.length} sections and ${diagnosticCodes.length} diagnostic codes (effective ${effectiveDate}).` };
}

/** Import from the extracted text of the official Part 4 PDF. */
export function importFromPdfText(text: string, effectiveDate: string, eCFRIssueDate?: string, method: "manual" | "auto" = "manual"): ImportOutput {
  const { sections, diagnosticCodes } = parsePdfText(text, effectiveDate, eCFRIssueDate || effectiveDate);
  return writeParsed(sections, diagnosticCodes, effectiveDate, eCFRIssueDate || effectiveDate, method,
    `Imported (${method}) from the official 38 C.F.R. Part 4 PDF for effective date ${effectiveDate}. Section index + verbatim section bodies verified; diagnostic-code index parsed conservatively (criteria preserved verbatim in section bodies).`);
}

/** Import directly from a file path (.xml, .json, or .pdf). */
export function importFromFile(filePath: string, effectiveDate: string, eCFRIssueDate?: string, method: "manual" | "auto" = "manual"): ImportOutput {
  if (/\.pdf$/i.test(filePath)) {
    // Extract text with the local `pdftotext -layout` (no cloud converter — directive §13).
    const text = execFileSync("pdftotext", ["-layout", filePath, "-"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return importFromPdfText(text, effectiveDate, eCFRIssueDate, method);
  }
  const content = fs.readFileSync(filePath, "utf8");
  return importFromContent({ content, filenameHint: filePath, effectiveDate, eCFRIssueDate, method });
}

// CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const args = process.argv.slice(2);
  const file = args.find((a) => !a.startsWith("--"));
  const date = (args.find((a) => a.startsWith("--date=")) || "").split("=")[1];
  const issue = (args.find((a) => a.startsWith("--issue=")) || "").split("=")[1];
  if (!file || !date) {
    console.error("Usage: npx tsx server/regulatory/importLocal.ts <file.xml|file.json> --date=YYYY-MM-DD [--issue=YYYY-MM-DD]");
    process.exit(2);
  }
  const out = importFromFile(file, date, issue || undefined, "manual");
  console.log(out.message);
  if (out.validation.warnings.length) console.log("Warnings:\n- " + out.validation.warnings.join("\n- "));
  if (!out.ok) { console.error("Errors:\n- " + out.validation.errors.join("\n- ")); process.exit(1); }
  console.log(`Dataset v${out.manifest?.datasetVersion} written. checksum ${out.manifest?.checksum?.slice(0, 12)}…`);
}
