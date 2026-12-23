/**
 * Regulatory reference library routes (directive §9) + admin update mechanism (§3).
 *
 * Public reads return ONLY verified, sourced content or an explicit "unverified"
 * notice (never a guessed code/citation). The admin update route triggers the
 * authoritative eCFR ingestion and is gated by an env allowlist (deny by default).
 * No LLM is used anywhere here (§7).
 */

import type { Express, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { requireInsforgeAuth } from "../insforge-auth";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getManifest, getSection, getDiagnosticCode, search, loadDataset } from "./store";
import { importFromContent } from "./importLocal";

const __dirnameReg = path.dirname(fileURLToPath(import.meta.url));
const HISTORY_PATH = path.join(__dirnameReg, "data", "version-history.json");

function isAdmin(req: Request): boolean {
  const allow = (process.env.REGULATORY_ADMIN_EMAILS || "")
    .split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  const email = String((req as any).user?.email || "").toLowerCase();
  const role = String((req as any).user?.role || "").toLowerCase();
  return role === "admin" || (email !== "" && allow.includes(email));
}

export function registerRegulatoryRoutes(app: Express) {
  const limiter = rateLimit({ windowMs: 10 * 60 * 1000, max: 120, standardHeaders: true, legacyHeaders: false });

  // Dataset version/provenance (directive §3 version control is visible to clients).
  app.get("/api/regulatory/manifest", limiter, (_req: Request, res: Response) => {
    return res.json(getManifest());
  });

  // Section lookup — verified entry or explicit unverified notice.
  app.get("/api/regulatory/section/:section", limiter, (req: Request, res: Response) => {
    return res.json(getSection(req.params.section));
  });

  // Diagnostic-code lookup — verified entry or explicit unverified notice.
  app.get("/api/regulatory/diagnostic/:code", limiter, (req: Request, res: Response) => {
    return res.json(getDiagnosticCode(req.params.code));
  });

  // Keyword search across verified content only.
  app.get("/api/regulatory/search", limiter, (req: Request, res: Response) => {
    return res.json(search(String(req.query.q || "")));
  });

  // Version history ledger (directive §6).
  app.get("/api/regulatory/history", limiter, (_req: Request, res: Response) => {
    try { return res.json(JSON.parse(fs.readFileSync(HISTORY_PATH, "utf8"))); }
    catch { return res.json([]); }
  });

  // Admin: MANUAL import of an uploaded official file (directive items 2, 3).
  // Body: { content: "<xml or json>", effectiveDate: "YYYY-MM-DD", eCFRIssueDate?, filenameHint? }
  // Writes the dataset only if validation passes (directive §8).
  app.post("/api/admin/regulatory/import", requireInsforgeAuth(), limiter, (req: Request, res: Response) => {
    if (!isAdmin(req)) return res.status(403).json({ message: "Administrator access required." });
    const { content, effectiveDate, eCFRIssueDate, filenameHint } = req.body || {};
    if (typeof content !== "string" || !content.trim()) return res.status(400).json({ message: "Missing file content." });
    if (typeof effectiveDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate)) return res.status(400).json({ message: "effectiveDate (YYYY-MM-DD) is required." });
    const out = importFromContent({ content, effectiveDate, eCFRIssueDate, filenameHint, method: "manual" });
    loadDataset(true);
    return res.status(out.ok ? 200 : 422).json(out);
  });

  // Admin: trigger authoritative re-ingestion from eCFR and bump the dataset version.
  // Deny-by-default: requires auth AND membership in REGULATORY_ADMIN_EMAILS (or role=admin).
  app.post("/api/admin/regulatory/update", requireInsforgeAuth(), limiter, async (req: Request, res: Response) => {
    if (!isAdmin(req)) return res.status(403).json({ message: "Administrator access required." });
    try {
      // Imported lazily so a missing/blocked network dependency can't affect read routes.
      const { ingest } = await import("./ingestEcfr");
      const ds = await ingest(typeof req.body?.effectiveDate === "string" ? req.body.effectiveDate : undefined);
      loadDataset(true); // refresh cache
      return res.json({ ok: true, manifest: ds.manifest });
    } catch (err: any) {
      return res.status(502).json({
        ok: false,
        message: "Ingestion failed. Confirm www.ecfr.gov is reachable from the server environment.",
        detail: err?.message || String(err),
      });
    }
  });
}
