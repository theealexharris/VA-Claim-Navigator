/**
 * Phase B regulatory subsystem tests (no network; synthetic eCFR-shaped input).
 * Verifies parsers, store integrity, version control, and the no-fabrication guarantee.
 * Run: npx tsx server/regulatory/testRegulatory.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseStructureForPart4, parsePart4DiagnosticCodes } from "./ingestEcfr";
import { getManifest, getSection, getDiagnosticCode, verifiedCitationOrNotice, computeChecksum, loadDataset } from "./store";
import { UNVERIFIED_NOTICE } from "./schema";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const fx = JSON.parse(fs.readFileSync(path.join(__dirname, "__fixtures__", "synthetic-ecfr.json"), "utf8"));

let failures = 0;
const check = (name: string, cond: boolean, extra = "") => { console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`); if (!cond) failures++; };

// 1. Structure parser extracts only Part 4 sections, with headings + provenance
const sections = parseStructureForPart4(fx.structure, "2025-01-01", "2025-01-01");
check("parses Part 4 sections", sections.length === 3, `got ${sections.length}`);
check("excludes non-Part-4 sections", !sections.some((s) => s.section === "5.1"));
check("captures official heading", sections.some((s) => s.section === "4.71a" && /musculoskeletal/.test(s.heading)));
check("every section has source + verified status", sections.every((s) => s.source.url && s.source.effectiveDate && s.status === "verified"));

// 2. Diagnostic-code parser is conservative + verbatim
const codes = parsePart4DiagnosticCodes(fx.part4Xml, "2025-01-01", "2025-01-01");
check("parses a diagnostic code from XML", codes.length === 1 && codes[0].code === "9999");
check("associates code with nearest section", codes[0]?.section === "4.71a");
check("code carries source + verified status", !!codes[0]?.source.url && codes[0]?.status === "verified");

// 3. Checksum is deterministic
const c1 = computeChecksum({ sections, diagnosticCodes: codes });
const c2 = computeChecksum({ sections, diagnosticCodes: codes });
check("checksum deterministic", c1 === c2 && c1.length === 64);

// 4. Shipped (pending) dataset: version control + no fabrication guarantee
const manifest = getManifest();
check("manifest present with version", typeof manifest.datasetVersion === "string" && manifest.title === 38 && manifest.part === 4);
check("manifest status is valid", manifest.status === "pending-ingestion" || manifest.status === "ingested");

// 5. NO FABRICATION: lookups for content that does NOT exist return the unverified notice, never a guess
const sec = getSection("4.99999");
check("nonexistent section -> unverified notice (not a guess)", !sec.found && sec.notice === UNVERIFIED_NOTICE);
const dc = getDiagnosticCode("0000");
check("nonexistent DC -> unverified notice (not a guess)", !dc.found && dc.notice === UNVERIFIED_NOTICE);
const cite = verifiedCitationOrNotice("0000");
check("citation replacement -> notice when unverified (replaces LLM guess)", cite.verified === false && cite.citation === null && !!cite.notice);

// 6. Dataset reloads without throwing
try { loadDataset(true); check("dataset reloads", true); } catch { check("dataset reloads", false); }

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
