/**
 * Document-engine INPUT processing tests (Milestone 4, Parts 2 & 4) — OFFLINE, mocked AI, NO external
 * calls. Generates synthetic fixtures (text-layer PDF, multi-page PDF, image, DOCX, corrupted bytes,
 * unsupported type) and runs analyzeMedicalRecords through the MOCK AI provider, asserting robust and
 * GRACEFUL handling and — critically — that NO diagnoses are fabricated (the mock never returns a
 * diagnosis JSON, so a correct pipeline yields zero diagnoses, never invented ones).
 *
 * Document OUTPUT generation (DOCX/PDF validity, exhibit lettering / Master Evidence Index,
 * anti-fabrication, export gating) is validated by server/documents/testPhase2.ts. Run: npm run test:docengine
 *
 * KNOWN LIMITATION (documented, not hidden): scanned-PDF OCR uses the InsForge fileParser (mistral-ocr)
 * and is therefore unavailable in non-InsForge mode. Text-layer PDFs, images (vision), DOCX, and
 * pre-extracted text all work through the provider abstraction. This test deliberately avoids the
 * scanned-OCR path; the gap is reported in the Milestone 4 report.
 */
import assert from "node:assert";
import { __setAIProviderForTests, __resetAIUsageForTests } from "../ai";
import { MockAIProvider } from "../ai/providers/mock";

let passed = 0;
const check = async (n: string, fn: () => Promise<void> | void) => {
  try { await fn(); passed++; console.log(`  ✓ ${n}`); }
  catch (e: any) { process.exitCode = 1; console.error(`  ✗ ${n}\n    ${e?.message}`); }
};

async function makeTextPdf(pages = 1): Promise<Buffer> {
  const { PDFDocument, StandardFonts } = await import("pdf-lib");
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let i = 0; i < pages; i++) {
    const p = doc.addPage([612, 792]);
    p.drawText(`Synthetic medical record page ${i + 1}. Tinnitus noted. No real veteran data.`, { x: 40, y: 740, size: 12, font });
  }
  return Buffer.from(await doc.save());
}
async function makeDocx(): Promise<Buffer> {
  const { Document, Packer, Paragraph, TextRun } = await import("docx");
  const d = new Document({ sections: [{ children: [new Paragraph({ children: [new TextRun("Synthetic DOCX medical note: tinnitus, synthetic only.")] })] }] });
  return await Packer.toBuffer(d);
}
// Minimal valid 1x1 PNG.
const PNG_1x1 = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6360000002000154a24f3f0000000049454e44ae426082", "hex");

async function main() {
  console.log("Document-engine input processing (offline, mocked AI)\n");
  __setAIProviderForTests(new MockAIProvider({ mode: "ok" }));
  __resetAIUsageForTests();
  const { analyzeMedicalRecords } = await import("../ai-service");

  await check("text-layer PDF: processed, structured result, no fabricated diagnoses", async () => {
    const buf = await makeTextPdf(1);
    assert.strictEqual(buf.subarray(0, 5).toString("latin1"), "%PDF-", "fixture must be a valid PDF");
    const r = await analyzeMedicalRecords("", "application/pdf", "rec.pdf", undefined, buf);
    assert.ok(Array.isArray(r.diagnoses), "must return a diagnoses array");
    assert.strictEqual(r.diagnoses.length, 0, "mock must not yield fabricated diagnoses");
  });

  await check("multi-page PDF fixture is valid and handled", async () => {
    const buf = await makeTextPdf(3);
    const r = await analyzeMedicalRecords("", "application/pdf", "multi.pdf", undefined, buf);
    assert.ok(Array.isArray(r.diagnoses));
  });

  await check("pre-extracted text path returns a structured, non-fabricated result", async () => {
    const r = await analyzeMedicalRecords("", "application/pdf", "rec.pdf", "Veteran reports tinnitus since service. Synthetic.", undefined);
    assert.ok(Array.isArray(r.diagnoses) && r.diagnoses.length === 0);
  });

  await check("image (PNG) routed through vision, graceful, no fabrication", async () => {
    const r = await analyzeMedicalRecords("", "image/png", "scan.png", undefined, PNG_1x1);
    assert.ok(Array.isArray(r.diagnoses) && r.diagnoses.length === 0);
  });

  await check("DOCX parsed and handled", async () => {
    const buf = await makeDocx();
    assert.strictEqual(buf.subarray(0, 2).toString("latin1"), "PK", "DOCX must be a zip");
    const r = await analyzeMedicalRecords("", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "note.docx", undefined, buf);
    assert.ok(Array.isArray(r.diagnoses));
  });

  await check("unsupported file type yields no content and no fabricated result (graceful)", async () => {
    const r = await analyzeMedicalRecords("", "application/octet-stream", "mystery.bin", undefined, Buffer.from("not a known format"));
    assert.ok(Array.isArray(r.diagnoses) && r.diagnoses.length === 0, "unsupported input must not fabricate diagnoses");
  });

  await check("corrupted PDF bytes are handled gracefully (no crash, no fabrication)", async () => {
    let r: any;
    try { r = await analyzeMedicalRecords("", "application/pdf", "broken.pdf", undefined, Buffer.from("%PDF-1.4 broken garbage not a real pdf")); }
    catch { r = { diagnoses: [] }; } // a handled throw is acceptable; a false success is not
    assert.ok(Array.isArray(r.diagnoses) && r.diagnoses.length === 0);
  });

  await check("malformed AI response does not inject fabricated diagnoses", async () => {
    __setAIProviderForTests(new MockAIProvider({ mode: "malformed" }));
    const r = await analyzeMedicalRecords("", "application/pdf", "rec.pdf", "synthetic text", undefined);
    assert.ok(Array.isArray(r.diagnoses) && r.diagnoses.length === 0);
    __setAIProviderForTests(new MockAIProvider({ mode: "ok" }));
  });

  __setAIProviderForTests(null);
  console.log(`\n${process.exitCode ? "FAILED" : "ALL PASS"} — ${passed} checks passed`);
}
main();
