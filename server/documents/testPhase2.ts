/**
 * Phase 2 functional + security test (synthetic data only, directive §18).
 * Verifies: DOCX export, PDF export, automatic exhibit lettering, conditional
 * sections, export-blocked-until-verified gating, and page-range validation.
 * Run: npx tsx server/documents/testPhase2.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderNarrativeDocx, validateForExport } from "./narrativeRenderer";
import { renderNarrativePdf } from "./narrativePdf";
import { exhibitIdForIndex, relabelExhibits } from "./exhibitLettering";
import type { PersonalNarrativeDocument } from "./narrative.model";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const fixturePath = path.join(repoRoot, "docs", "modernization", "templates", "synthetic-fixture.json");
const pageCounts = { "sample-service-doc.pdf": 4, "sample-medical.pdf": 2 };

let failures = 0;
function check(name: string, cond: boolean, extra = "") {
  console.log(`${cond ? "PASS" : "FAIL"}  ${name}${extra ? "  — " + extra : ""}`);
  if (!cond) failures++;
}

async function main() {
  const base = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as PersonalNarrativeDocument;

  // 1. Automatic exhibit lettering sequence
  check("lettering A/Z/A1/Z1/A2", ["A","Z","A1","Z1","A2"].every((v,i)=>exhibitIdForIndex([0,25,26,51,52][i])===v));
  const relettered = relabelExhibits([{id:"x"},{id:"y"},{id:"z"}]);
  check("relabel resets to A,B,C", relettered.map(e=>e.id).join("")==="ABC");

  // 2. Valid document exports to DOCX + PDF
  const okCheck = validateForExport(base, pageCounts);
  check("valid doc passes preconditions", okCheck.ok, okCheck.errors.join("; "));
  const docx = await renderNarrativeDocx(base, { pageCounts });
  check("DOCX is a valid zip", docx.subarray(0,2).toString("latin1")==="PK" && docx.includes(Buffer.from("word/document.xml")), `${docx.length}b`);
  const pdf = await renderNarrativePdf(base, { pageCounts });
  check("PDF has %PDF header", pdf.subarray(0,5).toString("latin1")==="%PDF-", `${pdf.length}b`);
  check("PDF has EOF marker", pdf.includes(Buffer.from("%%EOF")));

  const outDir = path.join(repoRoot, "tmp"); fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "phase2-narrative.docx"), docx);
  fs.writeFileSync(path.join(outDir, "phase2-narrative.pdf"), pdf);

  // 3. Security/gating: export blocked until Section VIII confirmed
  const unverified = JSON.parse(JSON.stringify(base)) as PersonalNarrativeDocument;
  unverified.verification.confirmed = false;
  const unverifiedCheck = validateForExport(unverified, pageCounts);
  check("unverified doc blocked", !unverifiedCheck.ok && unverifiedCheck.errors.some(e=>/Section VIII/.test(e)));
  let docxThrew = false;
  try { await renderNarrativeDocx(unverified, { pageCounts }); } catch { docxThrew = true; }
  check("DOCX export throws when unverified", docxThrew);
  let pdfThrew = false;
  try { await renderNarrativePdf(unverified, { pageCounts }); } catch { pdfThrew = true; }
  check("PDF export throws when unverified", pdfThrew);

  // 4. Page-range validation against real source page count
  const bad = JSON.parse(JSON.stringify(base)) as PersonalNarrativeDocument;
  bad.exhibits[0].pageEnd = 9999;
  const badCheck = validateForExport(bad, pageCounts);
  check("out-of-range exhibit rejected", !badCheck.ok && badCheck.errors.some(e=>/exceeds source/.test(e)));

  // 5. Conditional sections: empty optional sections are omitted
  const minimal = JSON.parse(JSON.stringify(base)) as PersonalNarrativeDocument;
  delete (minimal as any).experiences; delete (minimal as any).observations; delete (minimal as any).additional; delete (minimal as any).records;
  const minDocx = await renderNarrativeDocx(minimal, { pageCounts });
  check("minimal doc still exports", minDocx.length > 1000);

  // 6. Neutrality: no agency addressing, no invented 160-page count in output
  const mammoth = (await import("mammoth")).default;
  fs.writeFileSync(path.join(outDir, "_neutral-check.docx"), docx);
  const text = (await mammoth.extractRawText({ path: path.join(outDir, "_neutral-check.docx") })).value;
  check("no agency addressing in output", !/Intake Center|Department of Veterans Affairs/i.test(text));
  check("no invented 160-page count", !/160[- ]page|160 pages/i.test(text));

  console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
  process.exit(failures === 0 ? 0 : 1);
}
main().catch((e)=>{ console.error(e); process.exit(1); });
