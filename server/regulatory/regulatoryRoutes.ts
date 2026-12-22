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
import { getManifest, getSection, getDiagnosticCode, search, loadDataset } from "./store";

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
