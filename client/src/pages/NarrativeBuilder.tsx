import { useState, useEffect, useMemo, useCallback } from "react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import { authFetch } from "@/lib/api-helpers";
import { FileText, FileDown, Plus, Trash2, ShieldCheck, Eye, AlertTriangle } from "lucide-react";

/* ─────────────────────────────────────────────────────────────────────────
   Public, neutral template model (mirrors server/documents/narrative.model.ts).
   No claim-specific legal fields. Session-only; nothing persisted server-side.
   ───────────────────────────────────────────────────────────────────────── */

type RecordsStatus = "yes" | "no" | "unknown";
interface Exhibit {
  title: string; type: string; sourceFilename: string; date?: string;
  pageStart: number; pageEnd: number; description: string; notes?: string;
  sourcePageCount?: number; // known total pages of the source file, for validation
}
interface NarrativeDoc {
  personal: { fullName: string; phone?: string; email?: string; city?: string; state?: string; ssnLast4?: string };
  service: { branch?: string; component?: string; startDate?: string; endDate?: string; hasDD214?: boolean };
  experiences: { body: string };
  records: { status: RecordsStatus; includeStatement: boolean; requested?: string; dateRequested?: string; received?: string; stillUnavailable?: string; pagesReceived?: number; userExplanation?: string };
  observations: { body: string };
  additional: { body: string };
  exhibits: Exhibit[];
  verification: { statement: string; confirmed: boolean; confirmedAt?: string };
  signature: { name?: string; date?: string };
}

const SESSION_KEY = "narrativeDraft";
const DOC_TYPES = ["service-documentation", "medical-record", "correspondence", "photograph", "other"];

function emptyDoc(): NarrativeDoc {
  return {
    personal: { fullName: "" },
    service: {},
    experiences: { body: "" },
    records: { status: "unknown", includeStatement: false },
    observations: { body: "" },
    additional: { body: "" },
    exhibits: [],
    verification: { statement: "I have reviewed this document and it reflects my own information.", confirmed: false },
    signature: {},
  };
}

// Client mirror of automatic exhibit lettering: A..Z, A1..Z1, A2..Z2 ...
function exhibitId(i: number): string {
  const letter = String.fromCharCode(65 + (i % 26));
  const group = Math.floor(i / 26);
  return group === 0 ? letter : `${letter}${group}`;
}

export default function NarrativeBuilder() {
  const { toast } = useToast();
  const [doc, setDoc] = useState<NarrativeDoc>(() => {
    try { const s = sessionStorage.getItem(SESSION_KEY); if (s) return { ...emptyDoc(), ...JSON.parse(s) }; } catch {}
    return emptyDoc();
  });
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [showDelete, setShowDelete] = useState(false);

  // Persist to session only (never to server/localStorage).
  useEffect(() => { try { sessionStorage.setItem(SESSION_KEY, JSON.stringify(doc)); } catch {} }, [doc]);

  const set = <K extends keyof NarrativeDoc>(k: K, v: NarrativeDoc[K]) => setDoc((d) => ({ ...d, [k]: v }));

  // ── Exhibit editing ──
  const addExhibit = () => set("exhibits", [...doc.exhibits, { title: "", type: "service-documentation", sourceFilename: "", pageStart: 1, pageEnd: 1, description: "" }]);
  const updateExhibit = (i: number, patch: Partial<Exhibit>) =>
    set("exhibits", doc.exhibits.map((e, idx) => (idx === i ? { ...e, ...patch } : e)));
  const removeExhibit = (i: number) => set("exhibits", doc.exhibits.filter((_, idx) => idx !== i));

  // Build the export payload (server re-letters exhibits and validates).
  const payload = useMemo(() => {
    const pageCounts: Record<string, number> = {};
    doc.exhibits.forEach((e) => { if (e.sourceFilename && typeof e.sourcePageCount === "number") pageCounts[e.sourceFilename] = e.sourcePageCount; });
    const exhibits = doc.exhibits.map((e, i) => ({
      id: exhibitId(i), title: e.title, type: e.type, sourceFilename: e.sourceFilename,
      date: e.date, pageStart: Number(e.pageStart), pageEnd: Number(e.pageEnd), description: e.description, notes: e.notes,
    }));
    const document: any = { templateId: "public-personal-military-service-narrative", version: "1.0", ...doc, exhibits };
    return { document, pageCounts };
  }, [doc]);

  const validate = useCallback(async () => {
    setBusy(true); setErrors([]);
    try {
      const res = await authFetch("/api/narrative/validate", { method: "POST", body: JSON.stringify(payload) });
      const data = await res.json();
      setErrors(data.errors || []);
      if (data.ok) toast({ title: "Ready to export", description: "All checks passed." });
      return data.ok as boolean;
    } catch { toast({ title: "Validation error", description: "Please try again.", variant: "destructive" }); return false; }
    finally { setBusy(false); }
  }, [payload, toast]);

  const download = useCallback(async (fmt: "docx" | "pdf") => {
    if (!doc.verification.confirmed) { toast({ title: "Confirm first", description: "Please review and confirm Section VIII before exporting.", variant: "destructive" }); return; }
    setBusy(true);
    try {
      const res = await authFetch(`/api/narrative/export/${fmt}`, { method: "POST", body: JSON.stringify(payload) });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setErrors(d.message ? [d.message] : ["Export failed."]); toast({ title: "Export blocked", description: d.message || "Resolve the issues and try again.", variant: "destructive" }); return; }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `personal-military-service-narrative.${fmt}`;
      document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url);
      toast({ title: "Downloaded", description: `Your ${fmt.toUpperCase()} has been generated.` });
    } catch { toast({ title: "Export error", description: "Please try again.", variant: "destructive" }); }
    finally { setBusy(false); }
  }, [doc.verification.confirmed, payload, toast]);

  const endSession = useCallback(async () => {
    try { await authFetch("/api/narrative/session/delete", { method: "POST", body: JSON.stringify({}) }); } catch {}
    try { sessionStorage.removeItem(SESSION_KEY); } catch {}
    setDoc(emptyDoc()); setErrors([]); setShowDelete(false);
    toast({ title: "Session cleared", description: "Your document data was deleted from this device. No server copy is retained." });
  }, [toast]);

  return (
    <DashboardLayout>
      <div className="max-w-6xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-serif font-bold text-primary flex items-center gap-2">
            <FileText className="h-7 w-7 text-secondary" /> Personal Military Service Narrative
          </h1>
          <p className="text-muted-foreground mt-1">
            Organize your own information and documents. This is not an official VA form, a legal
            memorandum, or an automatically generated claims submission. You review and edit everything
            before export. Your data stays in this session only.
          </p>
        </div>

        <div className="grid gap-6 lg:grid-cols-2 items-start">
          {/* ── Editor ── */}
          <div className="space-y-6">
            <Card>
              <CardHeader><CardTitle className="text-lg">I. Personal Information</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <Field label="Full name" value={doc.personal.fullName} onChange={(v) => set("personal", { ...doc.personal, fullName: v })} />
                <Field label="Phone" value={doc.personal.phone || ""} onChange={(v) => set("personal", { ...doc.personal, phone: v })} />
                <Field label="Email" value={doc.personal.email || ""} onChange={(v) => set("personal", { ...doc.personal, email: v })} />
                <div className="grid grid-cols-2 gap-3">
                  <Field label="City" value={doc.personal.city || ""} onChange={(v) => set("personal", { ...doc.personal, city: v })} />
                  <Field label="State" value={doc.personal.state || ""} onChange={(v) => set("personal", { ...doc.personal, state: v })} />
                </div>
                <div className="text-xs text-muted-foreground">SSN is not included by default. Leave blank unless you choose to add a masked last-4 (session only).</div>
                <Field label="SSN last 4 (optional)" value={doc.personal.ssnLast4 || ""} onChange={(v) => set("personal", { ...doc.personal, ssnLast4: v.replace(/\D/g, "").slice(0, 4) })} />
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-lg">II. Military Service History</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <Field label="Branch of service" value={doc.service.branch || ""} onChange={(v) => set("service", { ...doc.service, branch: v })} />
                <Field label="Component (optional)" value={doc.service.component || ""} onChange={(v) => set("service", { ...doc.service, component: v })} />
                <div className="grid grid-cols-2 gap-3">
                  <Field label="Start date" value={doc.service.startDate || ""} onChange={(v) => set("service", { ...doc.service, startDate: v })} />
                  <Field label="End date" value={doc.service.endDate || ""} onChange={(v) => set("service", { ...doc.service, endDate: v })} />
                </div>
                <label className="flex items-center gap-2 text-sm">
                  <input type="checkbox" checked={!!doc.service.hasDD214} onChange={(e) => set("service", { ...doc.service, hasDD214: e.target.checked })} />
                  DD-214 available
                </label>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-lg">III. Personal Experiences & Background</CardTitle></CardHeader>
              <CardContent><Area value={doc.experiences.body} onChange={(v) => set("experiences", { body: v })} placeholder="Your own background, in your words. No diagnoses or legal conclusions are added." /></CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">IV. Availability of Personal Records</CardTitle>
                <CardDescription>Have you received the military and personal records you intended to obtain?</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex gap-2">
                  {(["yes", "no", "unknown"] as RecordsStatus[]).map((s) => (
                    <button key={s} type="button" onClick={() => set("records", { ...doc.records, status: s })}
                      className={`px-3 py-1.5 rounded-md border text-sm capitalize ${doc.records.status === s ? "border-secondary bg-secondary text-secondary-foreground" : "border-border hover:bg-muted"}`}>
                      {s === "yes" ? "Yes — complete" : s === "no" ? "No — some unavailable" : "Unknown"}
                    </button>
                  ))}
                </div>
                {doc.records.status !== "unknown" && (
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={doc.records.includeStatement} onChange={(e) => set("records", { ...doc.records, includeStatement: e.target.checked })} />
                    Include the optional confirmed statement in the document
                  </label>
                )}
                {doc.records.status === "no" && (
                  <div className="space-y-2">
                    <Field label="Records requested" value={doc.records.requested || ""} onChange={(v) => set("records", { ...doc.records, requested: v })} />
                    <Field label="Date of request" value={doc.records.dateRequested || ""} onChange={(v) => set("records", { ...doc.records, dateRequested: v })} />
                    <Field label="Records received" value={doc.records.received || ""} onChange={(v) => set("records", { ...doc.records, received: v })} />
                    <Field label="Records still unavailable" value={doc.records.stillUnavailable || ""} onChange={(v) => set("records", { ...doc.records, stillUnavailable: v })} />
                    <Field label="Pages received (only if you know)" value={doc.records.pagesReceived != null ? String(doc.records.pagesReceived) : ""} onChange={(v) => set("records", { ...doc.records, pagesReceived: v ? Number(v.replace(/\D/g, "")) : undefined })} />
                    <Area value={doc.records.userExplanation || ""} onChange={(v) => set("records", { ...doc.records, userExplanation: v })} placeholder="Additional personal explanation (optional)" />
                  </div>
                )}
                <p className="text-xs text-muted-foreground">No page count is ever invented, and the document never states records were lost, withheld, or destroyed.</p>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-lg">V. Personal Observations</CardTitle></CardHeader>
              <CardContent><Area value={doc.observations.body} onChange={(v) => set("observations", { body: v })} placeholder="Optional." /></CardContent>
            </Card>
            <Card>
              <CardHeader><CardTitle className="text-lg">VI. Additional Information</CardTitle></CardHeader>
              <CardContent><Area value={doc.additional.body} onChange={(v) => set("additional", { body: v })} placeholder="Optional." /></CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-lg">VII. Personal Document Index (Master Evidence Index)</CardTitle>
                <CardDescription>Exhibits are lettered automatically (A, B, C … then A1, B1 …). Page ranges are validated against each file's page count.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {doc.exhibits.map((ex, i) => (
                  <div key={i} className="rounded-lg border border-border p-3 space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-sm">EXHIBIT {exhibitId(i)}</span>
                      <Button type="button" variant="ghost" size="icon" onClick={() => removeExhibit(i)} aria-label="Remove exhibit"><Trash2 className="h-4 w-4 text-red-500" /></Button>
                    </div>
                    <Field label="Title" value={ex.title} onChange={(v) => updateExhibit(i, { title: v })} />
                    <div className="grid grid-cols-2 gap-2">
                      <div className="space-y-1">
                        <Label className="text-xs">Document type</Label>
                        <select className="w-full h-9 rounded-md border border-input bg-background px-2 text-sm" value={ex.type} onChange={(e) => updateExhibit(i, { type: e.target.value })}>
                          {DOC_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                        </select>
                      </div>
                      <Field label="Source filename" value={ex.sourceFilename} onChange={(v) => updateExhibit(i, { sourceFilename: v })} />
                    </div>
                    <div className="grid grid-cols-3 gap-2">
                      <Field label="Page start" value={String(ex.pageStart)} onChange={(v) => updateExhibit(i, { pageStart: Number(v.replace(/\D/g, "")) || 1 })} />
                      <Field label="Page end" value={String(ex.pageEnd)} onChange={(v) => updateExhibit(i, { pageEnd: Number(v.replace(/\D/g, "")) || 1 })} />
                      <Field label="Source total pages" value={ex.sourcePageCount != null ? String(ex.sourcePageCount) : ""} onChange={(v) => updateExhibit(i, { sourcePageCount: v ? Number(v.replace(/\D/g, "")) : undefined })} />
                    </div>
                    <Field label="Date (optional)" value={ex.date || ""} onChange={(v) => updateExhibit(i, { date: v })} />
                    <Area value={ex.description} onChange={(v) => updateExhibit(i, { description: v })} placeholder="Neutral description of contents" />
                    <Field label="Notes (optional)" value={ex.notes || ""} onChange={(v) => updateExhibit(i, { notes: v })} />
                  </div>
                ))}
                <Button type="button" variant="outline" onClick={addExhibit} className="gap-2"><Plus className="h-4 w-4" /> Add exhibit</Button>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-lg">VIII. Review & Verification</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <Area value={doc.verification.statement} onChange={(v) => set("verification", { ...doc.verification, statement: v })} />
                <label className="flex items-start gap-2 text-sm">
                  <input type="checkbox" checked={doc.verification.confirmed} onChange={(e) => set("verification", { ...doc.verification, confirmed: e.target.checked, confirmedAt: e.target.checked ? new Date().toISOString() : undefined })} />
                  <span className="flex items-center gap-1"><ShieldCheck className="h-4 w-4 text-green-600" /> I have reviewed this document and confirm it reflects my own information. (Required to export.)</span>
                </label>
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-lg">IX. Signature & Date</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-2 gap-3">
                <Field label="Signature (optional)" value={doc.signature.name || ""} onChange={(v) => set("signature", { ...doc.signature, name: v })} />
                <Field label="Date" value={doc.signature.date || ""} onChange={(v) => set("signature", { ...doc.signature, date: v })} />
              </CardContent>
            </Card>
          </div>

          {/* ── Preview + actions ── */}
          <div className="lg:sticky lg:top-20 space-y-4">
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-lg flex items-center gap-2"><Eye className="h-5 w-5 text-secondary" /> Live Preview</CardTitle></CardHeader>
              <CardContent>
                <div className="rounded-lg border border-border bg-white p-5 text-sm max-h-[460px] overflow-auto" style={{ fontFamily: "Georgia, serif" }}>
                  <Preview doc={doc} />
                </div>
              </CardContent>
            </Card>

            {errors.length > 0 && (
              <div className="rounded-lg border-2 border-amber-400 bg-amber-50 p-3 text-sm">
                <div className="flex items-center gap-2 font-semibold text-amber-800 mb-1"><AlertTriangle className="h-4 w-4" /> Resolve before export</div>
                <ul className="list-disc pl-5 text-amber-800 space-y-0.5">{errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
              </div>
            )}

            <div className="flex flex-wrap gap-3">
              <Button type="button" variant="outline" onClick={validate} disabled={busy}>Check readiness</Button>
              <Button type="button" onClick={() => download("docx")} disabled={busy || !doc.verification.confirmed} className="gap-2 bg-secondary text-secondary-foreground hover:bg-secondary/90"><FileDown className="h-4 w-4" /> Download Word</Button>
              <Button type="button" onClick={() => download("pdf")} disabled={busy || !doc.verification.confirmed} className="gap-2"><FileDown className="h-4 w-4" /> Download PDF</Button>
              <Button type="button" variant="ghost" onClick={() => setShowDelete(true)} className="text-red-600">End session & delete my data</Button>
            </div>
            {!doc.verification.confirmed && <p className="text-xs text-muted-foreground">Confirm Section VIII to enable downloads.</p>}
          </div>
        </div>
      </div>

      <Dialog open={showDelete} onOpenChange={setShowDelete}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-xl text-red-600">Delete your document data?</DialogTitle>
            <DialogDescription className="pt-2 text-foreground">
              This clears everything you entered from this device. No copy is stored on our servers. This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="flex justify-end gap-2 pt-2">
            <Button variant="outline" onClick={() => setShowDelete(false)}>Cancel</Button>
            <Button className="bg-red-600 hover:bg-red-700 text-white" onClick={endSession}>Delete</Button>
          </div>
        </DialogContent>
      </Dialog>
    </DashboardLayout>
  );
}

/* ── small inputs ── */
function Field({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <Input value={value} onChange={(e) => onChange(e.target.value)} />
    </div>
  );
}
function Area({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <textarea value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)}
      className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm min-h-[90px] resize-y focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
  );
}

/* ── read-only formatted preview ── */
function Preview({ doc }: { doc: NarrativeDoc }) {
  const show = (v?: string) => v && v.trim();
  return (
    <div className="space-y-3 text-gray-800">
      <p className="text-center font-bold text-[13px]">PERSONAL MILITARY SERVICE NARRATIVE AND SUPPORTING DOCUMENT INDEX</p>
      <section><p className="font-bold">I. Personal Information</p>
        <p>{doc.personal.fullName || "—"}</p>
        {show(doc.personal.phone) && <p>Phone: {doc.personal.phone}</p>}
        {show(doc.personal.email) && <p>Email: {doc.personal.email}</p>}
        {(show(doc.personal.city) || show(doc.personal.state)) && <p>Location: {[doc.personal.city, doc.personal.state].filter(Boolean).join(", ")}</p>}
        {show(doc.personal.ssnLast4) && <p>SSN (masked): XXX-XX-{doc.personal.ssnLast4}</p>}
      </section>
      <section><p className="font-bold">II. Military Service History</p>
        {show(doc.service.branch) && <p>Branch: {doc.service.branch}</p>}
        {show(doc.service.component) && <p>Component: {doc.service.component}</p>}
        {(show(doc.service.startDate) || show(doc.service.endDate)) && <p>Dates: {[doc.service.startDate, doc.service.endDate].filter(Boolean).join("–")}</p>}
        {doc.service.hasDD214 && <p>DD-214 available</p>}
      </section>
      {show(doc.experiences.body) && <section><p className="font-bold">III. Personal Experiences and Background</p><p className="whitespace-pre-wrap">{doc.experiences.body}</p></section>}
      {(doc.records.status === "unknown" ? false : doc.records.includeStatement) || doc.records.status === "unknown" ? (
        <section><p className="font-bold">IV. Availability of Personal Records</p>
          {doc.records.status === "yes" && doc.records.includeStatement && <p>I have received the records I intended to obtain in connection with organizing my personal information.</p>}
          {doc.records.status === "no" && doc.records.includeStatement && <p>Some of the records I requested remain unavailable to me at this time.</p>}
          {doc.records.status === "unknown" && <p>I cannot confirm whether my records are complete.</p>}
          {show(doc.records.requested) && <p>Records requested: {doc.records.requested}</p>}
          {typeof doc.records.pagesReceived === "number" && <p>Pages received: {doc.records.pagesReceived}</p>}
        </section>
      ) : null}
      {show(doc.observations.body) && <section><p className="font-bold">V. Personal Observations</p><p className="whitespace-pre-wrap">{doc.observations.body}</p></section>}
      {show(doc.additional.body) && <section><p className="font-bold">VI. Additional Information</p><p className="whitespace-pre-wrap">{doc.additional.body}</p></section>}
      <section><p className="font-bold">VII. Personal Document Index</p>
        {doc.exhibits.length === 0 ? <p className="text-muted-foreground">No documents indexed.</p> : doc.exhibits.map((e, i) => (
          <div key={i} className="mt-1"><p className="font-semibold">EXHIBIT {exhibitId(i)} — {e.title || "(untitled)"}</p>
            <p>Pages {e.pageStart}–{e.pageEnd}{e.sourceFilename ? ` · ${e.sourceFilename}` : ""}</p>
            {show(e.description) && <p>{e.description}</p>}</div>
        ))}
      </section>
      <section><p className="font-bold">VIII. Review and Verification</p><p>{doc.verification.statement}</p>
        <p className={doc.verification.confirmed ? "text-green-600" : "text-amber-700"}>{doc.verification.confirmed ? "Confirmed." : "Not yet confirmed."}</p></section>
      <section><p className="font-bold">IX. Signature and Date</p>
        <p>{doc.signature.name || "____________________________"}</p><p>{doc.signature.date || "____________"}</p></section>
    </div>
  );
}
