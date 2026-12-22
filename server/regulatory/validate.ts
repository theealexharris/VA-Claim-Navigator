/**
 * Dataset validation (directive §4 "validate completeness, accuracy, diagnostic
 * codes, regulatory sections, and effective dates"). Pure; no network, no LLM.
 *
 * A dataset is only allowed to be marked "ingested/verified" when it passes this
 * validation AND actually contains authoritative content (directive §8).
 */

import type { RegulatoryDataset } from "./schema";
import { computeChecksum } from "./store";

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
  stats: { sections: number; diagnosticCodes: number; checksum: string };
}

const SECTION_RE = /^4\.\d+[a-z]?$/;
const DC_RE = /^\d{4}$/;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateDataset(ds: RegulatoryDataset): ValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  // Must contain authoritative content to be considered importable (§8).
  if (!ds.sections || ds.sections.length === 0) {
    errors.push("No regulatory sections present — nothing was imported.");
  }

  // Effective date present + ISO.
  const eff = ds.manifest.effectiveDate;
  if (!eff || !ISO_DATE_RE.test(eff)) errors.push(`Manifest effectiveDate missing or not YYYY-MM-DD: ${eff}`);

  // Section integrity.
  const sectionIds = new Set<string>();
  ds.sections?.forEach((s) => {
    if (!SECTION_RE.test(s.section)) errors.push(`Invalid section number: "${s.section}"`);
    if (!s.heading || !s.heading.trim()) warnings.push(`Section ${s.section} has an empty heading.`);
    if (!s.source?.url || !ISO_DATE_RE.test(s.source?.effectiveDate || "")) errors.push(`Section ${s.section} missing source URL or effective date.`);
    if (sectionIds.has(s.section)) warnings.push(`Duplicate section ${s.section}.`);
    sectionIds.add(s.section);
  });

  // Diagnostic-code integrity (codes are optional, but if present must be valid + sourced + linked).
  ds.diagnosticCodes?.forEach((d) => {
    if (!DC_RE.test(d.code)) errors.push(`Invalid diagnostic code: "${d.code}"`);
    if (!d.title || !d.title.trim()) errors.push(`Diagnostic code ${d.code} has no title.`);
    if (!SECTION_RE.test(d.section)) warnings.push(`Diagnostic code ${d.code} references non-standard section "${d.section}".`);
    if (!d.source?.url) errors.push(`Diagnostic code ${d.code} missing source URL.`);
    d.ratings?.forEach((r) => {
      if (typeof r.percent !== "number" || r.percent < 0 || r.percent > 100) errors.push(`Diagnostic code ${d.code} has an invalid rating percent: ${r.percent}`);
    });
  });

  // Checksum + counts consistency.
  const checksum = computeChecksum(ds);
  if (ds.manifest.checksum && ds.manifest.checksum !== checksum) errors.push("Manifest checksum does not match data payload.");
  if (ds.manifest.sectionCount !== (ds.sections?.length ?? 0)) warnings.push("Manifest sectionCount does not match sections length.");
  if (ds.manifest.diagnosticCodeCount !== (ds.diagnosticCodes?.length ?? 0)) warnings.push("Manifest diagnosticCodeCount does not match diagnosticCodes length.");

  // Completeness heuristic (Part 4 has many sections; warn if suspiciously small).
  if ((ds.sections?.length ?? 0) > 0 && (ds.sections?.length ?? 0) < 20) {
    warnings.push(`Only ${ds.sections.length} sections imported — 38 C.F.R. Part 4 normally has many more; confirm the full Part 4 file was used.`);
  }

  return { ok: errors.length === 0, errors, warnings, stats: { sections: ds.sections?.length ?? 0, diagnosticCodes: ds.diagnosticCodes?.length ?? 0, checksum } };
}
