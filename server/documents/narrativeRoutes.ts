/**
 * Public Personal Narrative — export routes (Phase 2).
 *
 * STATELESS by design (directive §14): the document is sent in the request, rendered
 * on demand, and streamed back. Nothing is persisted server-side — no file storage,
 * no database row — so "document deletion" is simply the client clearing its own
 * session. These routes render ONLY the neutral public template and never touch the
 * restricted individualized-claims models or the AI engine.
 */

import type { Express, Request, Response } from "express";
import rateLimit from "express-rate-limit";
import { requireInsforgeAuth } from "../insforge-auth";
import type { PersonalNarrativeDocument } from "./narrative.model";
import { validateForExport, renderNarrativeDocx, type SourcePageCounts } from "./narrativeRenderer";
import { renderNarrativePdf } from "./narrativePdf";
import { relabelExhibits } from "./exhibitLettering";

const MAX_EXHIBITS = 26 * 100; // A..Z then A1..Z99

function coerce(body: any): { doc: PersonalNarrativeDocument; pageCounts: SourcePageCounts } | { error: string } {
  const doc = body?.document;
  if (!doc || typeof doc !== "object") return { error: "Missing document." };
  if (!Array.isArray(doc.exhibits)) doc.exhibits = [];
  if (doc.exhibits.length > MAX_EXHIBITS) return { error: "Too many exhibits." };
  // Always re-letter exhibits server-side so A,B,C… stay correct regardless of client edits.
  doc.exhibits = relabelExhibits(doc.exhibits);
  const pageCounts: SourcePageCounts = (body?.pageCounts && typeof body.pageCounts === "object") ? body.pageCounts : {};
  return { doc, pageCounts };
}

export function registerNarrativeRoutes(app: Express) {
  const limiter = rateLimit({
    windowMs: 10 * 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many document requests. Please wait a few minutes." },
  });

  // Validate export preconditions (used by the editor before enabling download).
  app.post("/api/narrative/validate", requireInsforgeAuth(), limiter, (req: Request, res: Response) => {
    const c = coerce(req.body);
    if ("error" in c) return res.status(400).json({ ok: false, errors: [c.error] });
    const result = validateForExport(c.doc, c.pageCounts);
    return res.json({ ...result, exhibits: c.doc.exhibits.map((e) => ({ id: e.id, title: e.title })) });
  });

  // DOCX export.
  app.post("/api/narrative/export/docx", requireInsforgeAuth(), limiter, async (req: Request, res: Response) => {
    const c = coerce(req.body);
    if ("error" in c) return res.status(400).json({ message: c.error });
    try {
      const buf = await renderNarrativeDocx(c.doc, { pageCounts: c.pageCounts });
      res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
      res.setHeader("Content-Disposition", 'attachment; filename="personal-military-service-narrative.docx"');
      return res.send(buf);
    } catch (err: any) {
      return res.status(422).json({ message: err?.message || "Export failed export preconditions." });
    }
  });

  // PDF export.
  app.post("/api/narrative/export/pdf", requireInsforgeAuth(), limiter, async (req: Request, res: Response) => {
    const c = coerce(req.body);
    if ("error" in c) return res.status(400).json({ message: c.error });
    try {
      const buf = await renderNarrativePdf(c.doc, { pageCounts: c.pageCounts });
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", 'attachment; filename="personal-military-service-narrative.pdf"');
      return res.send(buf);
    } catch (err: any) {
      return res.status(422).json({ message: err?.message || "Export failed export preconditions." });
    }
  });

  // Explicit session deletion acknowledgment. Server holds nothing; this confirms to the
  // client that no server-side copy exists to delete (the client clears its own session).
  app.post("/api/narrative/session/delete", requireInsforgeAuth(), limiter, (_req: Request, res: Response) => {
    return res.json({ ok: true, serverRetained: false, message: "No server-side document is retained; your session data has been cleared on this device." });
  });
}
