/**
 * Manual-import flow test (synthetic eCFR-shaped XML; no network).
 * Verifies the XML section parser, validation, dataset write, version history, and
 * the "don't mark verified unless validated" guarantee — then RESTORES the shipped
 * pending dataset so no synthetic content is left in the repository.
 * Run: npx tsx server/regulatory/testImport.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { importFromContent } from "./importLocal";
import { parseEcfrXmlSections } from "./ingestEcfr";
import { validateDataset } from "./validate";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "data", "38cfr-part4.json");
const HISTORY_PATH = path.join(__dirname, "data", "version-history.json");

let failures = 0;
const check = (n: string, c: boolean, e = "") => { console.log(`${c ? "PASS" : "FAIL"}  ${n}${e ? "  — " + e : ""}`); if (!c) failures++; };

// Snapshot current files to restore after the test.
const dataBackup = fs.readFileSync(DATA_PATH, "utf8");
const historyBackup = fs.existsSync(HISTORY_PATH) ? fs.readFileSync(HISTORY_PATH, "utf8") : null;

const SYNTHETIC_XML = `
<DIV6 N="4" TYPE="PART">
  <DIV8 N="4.1" TYPE="SECTION"><HEAD>§ 4.1 Essentials of evaluative rating.</HEAD><P>text</P></DIV8>
  <DIV8 N="4.2" TYPE="SECTION"><HEAD>§ 4.2 Interpretation of examination reports.</HEAD><P>text</P></DIV8>
  <DIV8 N="4.71a" TYPE="SECTION"><HEAD>§ 4.71a Schedule of ratings—musculoskeletal system.</HEAD>
    9999  Synthetic Test Condition.
  </DIV8>
</DIV6>`;

try {
  // 1. XML section parser
  const secs = parseEcfrXmlSections(SYNTHETIC_XML, "2026-12-01", "2026-12-01");
  check("XML parser extracts 3 sections", secs.length === 3, `got ${secs.length}`);
  check("XML parser strips the § number from heading", secs[0].heading.startsWith("Essentials"));

  // 2. Reject bad effective date (validation guard)
  const bad = importFromContent({ content: SYNTHETIC_XML, effectiveDate: "not-a-date", filenameHint: "x.xml", method: "manual" });
  check("rejects invalid effective date (not written)", !bad.ok);

  // 3. Successful import writes verified dataset + history
  const out = importFromContent({ content: SYNTHETIC_XML, effectiveDate: "2026-12-01", filenameHint: "title-38.xml", method: "manual" });
  check("import ok", out.ok, out.message);
  check("manifest marked ingested", out.manifest?.status === "ingested");
  check("effective date stamped", out.manifest?.effectiveDate === "2026-12-01");
  check("checksum present", (out.manifest?.checksum || "").length === 64);
  const written = JSON.parse(fs.readFileSync(DATA_PATH, "utf8"));
  check("dataset file populated", written.sections.length === 3 && written.diagnosticCodes.length === 1);
  const hist = JSON.parse(fs.readFileSync(HISTORY_PATH, "utf8"));
  check("version history appended", Array.isArray(hist) && hist.length >= 1 && hist[hist.length - 1].importMethod === "manual");

  // 4. Validation catches empty import (don't mark verified — directive §8)
  const emptyVal = validateDataset({ manifest: { ...written.manifest, effectiveDate: "2026-12-01" }, sections: [], diagnosticCodes: [] } as any);
  check("empty dataset fails validation", !emptyVal.ok && emptyVal.errors.some((e) => /No regulatory sections/.test(e)));
} finally {
  // Restore the shipped pending dataset and history so the repo stays clean.
  fs.writeFileSync(DATA_PATH, dataBackup);
  if (historyBackup === null) { try { fs.unlinkSync(HISTORY_PATH); } catch {} }
  else fs.writeFileSync(HISTORY_PATH, historyBackup);
}

console.log(failures === 0 ? "\nALL PASS (pending dataset restored)" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
