/**
 * PDF-parser test (synthetic TOC + body; no real data, no network).
 * Verifies TOC-driven headings, cross-reference rejection, verbatim body capture,
 * and conservative diagnostic-code extraction. Run: npx tsx server/regulatory/testPdf.ts
 */
import { parsePdfText } from "./pdfParser";

let failures = 0;
const check = (n: string, c: boolean, e = "") => { console.log(`${c ? "PASS" : "FAIL"}  ${n}${e ? "  — " + e : ""}`); if (!c) failures++; };

const SYNTHETIC = `
     § 4.1    Essentials of evaluative rating.
     § 4.71a  Schedule of ratings—musculoskeletal system.

PART 4—SCHEDULE FOR RATING DISABILITIES

§ 4.1 Essentials of evaluative rating.
     This section describes the essentials. A reference to § 4.71a mid-sentence
     may not also be assigned for that joint, unless otherwise directed.

§ 4.71a Schedule of ratings—musculoskeletal system.
     5003 Degenerative arthritis, other than post-traumatic:
     10%  symptomatic
     9999 etc.). when however the limitation of motion
`;

const { sections, diagnosticCodes } = parsePdfText(SYNTHETIC, "2026-12-21", "2026-12-21");

check("two sections parsed", sections.length === 2, `got ${sections.length}`);
const s41 = sections.find((s) => s.section === "4.1");
const s71 = sections.find((s) => s.section === "4.71a");
check("4.1 heading from TOC", s41?.heading === "Essentials of evaluative rating");
check("4.71a heading from TOC (not the cross-reference line)", s71?.heading === "Schedule of ratings—musculoskeletal system");
check("cross-reference did not create a bogus split", !sections.some((s) => /may not also be assigned/.test(s.heading)));
check("4.1 body captured verbatim", !!s41?.body && /describes the essentials/.test(s41.body!));
check("DC 5003 extracted + linked", diagnosticCodes.some((d) => d.code === "5003" && /Degenerative arthritis/.test(d.title) && d.section === "4.71a"));
check("junk 'etc.)' line NOT captured as a DC", !diagnosticCodes.some((d) => /^etc/i.test(d.title) || /^when/i.test(d.title)));
check("every record carries source + verified status", sections.every((s) => s.source.url && s.status === "verified") && diagnosticCodes.every((d) => d.status === "verified"));

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
