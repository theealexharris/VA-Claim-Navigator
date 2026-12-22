/**
 * Synthetic render test for the narrative DOCX engine (directive §18).
 * Uses SYNTHETIC data only. Produces a .docx and verifies it is a valid,
 * openable Office Open XML package. Run: npx tsx server/documents/renderSyntheticNarrative.ts
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { renderNarrativeDocx, validateForExport } from "./narrativeRenderer";
import type { PersonalNarrativeDocument } from "./narrative.model";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..");
const fixturePath = path.join(repoRoot, "docs", "modernization", "templates", "synthetic-fixture.json");

async function main() {
  const doc = JSON.parse(fs.readFileSync(fixturePath, "utf8")) as PersonalNarrativeDocument;

  // Validation: synthetic fixture declares known page counts for its sample files.
  const pageCounts = { "sample-service-doc.pdf": 4, "sample-medical.pdf": 2 };
  const check = validateForExport(doc, pageCounts);
  console.log("[test] preconditions ok:", check.ok, check.errors.length ? check.errors : "");

  // A deliberately out-of-range exhibit should be caught:
  const bad = JSON.parse(JSON.stringify(doc)) as PersonalNarrativeDocument;
  bad.exhibits[0].pageEnd = 999;
  const badCheck = validateForExport(bad, pageCounts);
  console.log("[test] out-of-range exhibit rejected:", !badCheck.ok, badCheck.errors[0] ?? "");

  const buf = await renderNarrativeDocx(doc, { pageCounts });
  const outDir = path.join(repoRoot, "tmp");
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "synthetic-narrative.docx");
  fs.writeFileSync(outPath, buf);

  // Verify it is a valid OOXML zip (PK magic + contains word/document.xml).
  const head = buf.subarray(0, 2).toString("latin1");
  const isZip = head === "PK";
  const hasDocXml = buf.includes(Buffer.from("word/document.xml"));
  console.log(`[test] wrote ${outPath} (${buf.length} bytes)`);
  console.log("[test] valid DOCX (PK zip):", isZip, "| contains word/document.xml:", hasDocXml);

  if (!check.ok || !isZip || !hasDocXml || badCheck.ok) {
    console.error("[test] FAILED");
    process.exit(1);
  }
  console.log("[test] PASSED");
}

main().catch((e) => { console.error(e); process.exit(1); });
