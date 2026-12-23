/**
 * Priority 4 — Regulatory database verification report (no network, no LLM).
 * Verifies the IMPORTED 38 C.F.R. Part 4 dataset: coverage, diagnostic codes, source
 * attribution, version date, checksum integrity, and unknown-code handling.
 * Run: npx tsx server/regulatory/verifyDataset.ts
 */
import { loadDataset, computeChecksum, getSection, getDiagnosticCode } from "./store";
import { validateDataset } from "./validate";

const ds = loadDataset(true);
const m = ds.manifest;
let fail = 0;
const ok = (n: string, c: boolean, extra = "") => { console.log(`${c ? "PASS" : "FAIL"}  ${n}${extra ? "  — " + extra : ""}`); if (!c) fail++; };

console.log("=== 38 C.F.R. Part 4 — Verification Report ===");
console.log(`version=${m.datasetVersion} status=${m.status} effective=${m.effectiveDate} eCFRIssue=${m.eCFRIssueDate}`);
console.log(`sections=${m.sectionCount} diagnosticCodes=${m.diagnosticCodeCount}`);

// 1. Ingested + validation passes
ok("dataset is ingested", m.status === "ingested");
const v = validateDataset(ds);
ok("structural validation passes", v.ok, v.errors.join("; "));
if (v.warnings.length) console.log("  warnings:", v.warnings.join(" | "));

// 2. Version date + source attribution
ok("effective date present (ISO)", /^\d{4}-\d{2}-\d{2}$/.test(m.effectiveDate || ""));
ok("every section carries an official source URL + date", ds.sections.every((s) => s.source.url.startsWith("https://www.ecfr.gov") && /^\d{4}-\d{2}-\d{2}$/.test(s.source.effectiveDate)));
ok("every diagnostic code carries source + section", ds.diagnosticCodes.every((d) => d.source.url.startsWith("https://www.ecfr.gov") && /^4\.\d+[a-z]?$/.test(d.section)));

// 3. Checksum integrity (recompute === manifest)
const recompute = computeChecksum(ds);
ok("checksum matches recomputed payload", recompute === m.checksum, `${recompute.slice(0, 12)}…`);

// 4. Coverage — key schedule sections present (the main rating schedules)
const KEY_SECTIONS = ["4.1", "4.2", "4.14", "4.16", "4.25", "4.71a", "4.73", "4.85", "4.87", "4.97", "4.104", "4.114", "4.118", "4.124a", "4.130", "4.150"];
const missingSections = KEY_SECTIONS.filter((s) => !getSection(s).found);
ok("key rating-schedule sections present", missingSections.length === 0, missingSections.length ? `missing: ${missingSections.join(",")}` : `${KEY_SECTIONS.length} checked`);

// 5. Diagnostic codes — well-known codes resolve to the correct governing section
const KEY_CODES: Array<[string, string]> = [["5003", "4.71a"], ["6260", "4.87"], ["7101", "4.104"], ["8045", "4.124a"], ["9411", "4.130"]];
let codeOk = 0;
for (const [code, sec] of KEY_CODES) { const r = getDiagnosticCode(code); if (r.found && r.data?.section === sec) codeOk++; else console.log(`  note: DC ${code} -> ${r.data?.section ?? "(not found)"} (expected ${sec})`); }
ok("well-known diagnostic codes map to correct sections", codeOk === KEY_CODES.length, `${codeOk}/${KEY_CODES.length}`);

// 6. Rating criteria / tables / notes preserved verbatim in section bodies
const s471a = getSection("4.71a").data;
ok("section bodies retain verbatim rating text", !!s471a?.body && s471a.body.length > 5000 && /\d{4}\s/.test(s471a.body));
ok("notes/exceptions preserved (sample 'Note')", ds.sections.some((s) => /note:|note \(/i.test(s.body || "")));

// 7. Unknown-code handling — never fabricate
const unknownDc = getDiagnosticCode("0000");
const unknownSec = getSection("4.99999");
ok("unknown diagnostic code -> unverified notice (no guess)", !unknownDc.found && !!unknownDc.notice);
ok("unknown section -> unverified notice (no guess)", !unknownSec.found && !!unknownSec.notice);

// 8. No AI-generated citations — all content is verbatim/sourced (no 'ratings' fabricated)
ok("diagnostic codes do not contain fabricated rating arrays", ds.diagnosticCodes.every((d) => Array.isArray(d.ratings) && d.ratings.length === 0));

console.log(fail === 0 ? "\nVERIFICATION: ALL PASS" : `\nVERIFICATION: ${fail} FAILURE(S)`);
process.exit(fail === 0 ? 0 : 1);
