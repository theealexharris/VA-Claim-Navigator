/**
 * Regulatory dataset store + authoritative reference service.
 *
 * Loads the versioned 38 C.F.R. Part 4 dataset from disk and answers lookups.
 * Core guarantee (directive §4, §9): it returns ONLY verified, sourced content,
 * or an explicit "unverified" notice. It NEVER invents a code, citation, or
 * rating criterion, and it uses NO LLM (directive §7).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import crypto from "node:crypto";
import type {
  RegulatoryDataset, RegulatorySection, DiagnosticCode, ReferenceResult, DatasetManifest,
} from "./schema";
import { UNVERIFIED_NOTICE } from "./schema";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_PATH = path.join(__dirname, "data", "38cfr-part4.json");

let cache: RegulatoryDataset | null = null;

export function loadDataset(forceReload = false): RegulatoryDataset {
  if (cache && !forceReload) return cache;
  const raw = fs.readFileSync(DATA_PATH, "utf8");
  cache = JSON.parse(raw) as RegulatoryDataset;
  return cache;
}

/** sha256 of the data payload — used by ingestion to stamp the manifest and by tests. */
export function computeChecksum(ds: Pick<RegulatoryDataset, "sections" | "diagnosticCodes">): string {
  const payload = JSON.stringify({ sections: ds.sections, diagnosticCodes: ds.diagnosticCodes });
  return crypto.createHash("sha256").update(payload).digest("hex");
}

export function getManifest(): DatasetManifest {
  return loadDataset().manifest;
}

/** True only when the dataset has been populated from the authoritative source. */
export function isIngested(): boolean {
  return loadDataset().manifest.status === "ingested";
}

function unverified<T>(): ReferenceResult<T> {
  return { found: false, verified: false, notice: UNVERIFIED_NOTICE };
}

/** Look up a section (e.g., "4.71a"). Verified entry or explicit unverified notice. */
export function getSection(section: string): ReferenceResult<RegulatorySection> {
  const ds = loadDataset();
  const hit = ds.sections.find((s) => s.section === String(section).trim());
  if (hit && hit.status === "verified") return { found: true, verified: true, data: hit };
  return unverified<RegulatorySection>();
}

/** Look up a diagnostic code (e.g., "5003"). Verified entry or explicit unverified notice. */
export function getDiagnosticCode(code: string): ReferenceResult<DiagnosticCode> {
  const ds = loadDataset();
  const hit = ds.diagnosticCodes.find((d) => d.code === String(code).trim());
  if (hit && hit.status === "verified") return { found: true, verified: true, data: hit };
  return unverified<DiagnosticCode>();
}

/** Keyword search across verified sections/codes only (for the reference library UI). */
export function search(query: string): { sections: RegulatorySection[]; diagnosticCodes: DiagnosticCode[]; verifiedOnly: true } {
  const q = String(query || "").trim().toLowerCase();
  const ds = loadDataset();
  if (!q) return { sections: [], diagnosticCodes: [], verifiedOnly: true };
  return {
    sections: ds.sections.filter((s) => s.status === "verified" && (s.section.toLowerCase().includes(q) || s.heading.toLowerCase().includes(q))),
    diagnosticCodes: ds.diagnosticCodes.filter((d) => d.status === "verified" && (d.code.includes(q) || d.title.toLowerCase().includes(q))),
    verifiedOnly: true,
  };
}

/**
 * Authoritative replacement for LLM-generated citations (directive §4).
 * Given a code the analysis engine mentioned, return the VERIFIED citation or a
 * notice. Callers must present this instead of trusting model-generated citations.
 */
export function verifiedCitationOrNotice(code: string): { citation: string | null; verified: boolean; notice?: string; source?: string } {
  const r = getDiagnosticCode(code);
  if (r.found && r.data) {
    return {
      citation: `38 C.F.R. § ${r.data.section}, Diagnostic Code ${r.data.code}`,
      verified: true,
      source: r.data.source.url,
    };
  }
  return { citation: null, verified: false, notice: UNVERIFIED_NOTICE };
}
