import { useState, useEffect, useCallback } from "react";
import { DashboardLayout } from "@/components/layout/DashboardLayout";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { apiUrl } from "@/lib/api-helpers";
import { Scale, Search, BookOpen, ShieldCheck, AlertTriangle, ExternalLink } from "lucide-react";

/* Searchable 38 C.F.R. Part 4 reference library (directive §9 / Phase A item 9).
   Reads the verified, version-controlled dataset via /api/regulatory/*. Shows an
   explicit "unverified" notice for anything not in the authoritative dataset. */

interface Manifest {
  datasetVersion: string; status: string; effectiveDate: string | null;
  sectionCount: number; diagnosticCodeCount: number; checksum: string | null; coverageNotice: string;
}
interface SectionHit { section: string; heading: string; }
interface DiagHit { code: string; title: string; }
interface SearchResults { sections: SectionHit[]; diagnosticCodes: DiagHit[]; }
interface SectionDetail { found: boolean; verified: boolean; notice?: string; data?: { section: string; heading: string; body?: string; source: { url: string; effectiveDate: string } }; }
interface DiagDetail { found: boolean; verified: boolean; notice?: string; data?: { code: string; title: string; section: string; source: { url: string; effectiveDate: string } }; }

export default function RegulatoryLibrary() {
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [q, setQ] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [busy, setBusy] = useState(false);
  const [detail, setDetail] = useState<{ kind: "section" | "diagnostic"; payload: SectionDetail | DiagDetail } | null>(null);

  useEffect(() => { fetch(apiUrl("/api/regulatory/manifest")).then((r) => r.json()).then(setManifest).catch(() => {}); }, []);

  const doSearch = useCallback(async (query: string) => {
    if (!query.trim()) { setResults(null); return; }
    setBusy(true);
    try { setResults(await (await fetch(apiUrl(`/api/regulatory/search?q=${encodeURIComponent(query)}`))).json()); }
    finally { setBusy(false); }
  }, []);

  const openSection = async (section: string) => {
    const r = await fetch(apiUrl(`/api/regulatory/section/${encodeURIComponent(section)}`)).then((x) => x.json());
    setDetail({ kind: "section", payload: r });
  };
  const openDiagnostic = async (code: string) => {
    const r = await fetch(apiUrl(`/api/regulatory/diagnostic/${encodeURIComponent(code)}`)).then((x) => x.json());
    setDetail({ kind: "diagnostic", payload: r });
  };

  const ingested = manifest?.status === "ingested";

  return (
    <DashboardLayout>
      <div className="max-w-5xl mx-auto space-y-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-serif font-bold text-primary flex items-center gap-2">
            <Scale className="h-7 w-7 text-secondary" /> Regulatory Reference Library
          </h1>
          <p className="text-muted-foreground mt-1">
            Search 38 C.F.R. Part 4 (Schedule for Rating Disabilities) for general educational reference.
            This library shows verified content from the official source — it never guesses a code or citation.
          </p>
        </div>

        {/* Version / provenance banner */}
        <Card className={ingested ? "border-green-200 bg-green-50/50" : "border-amber-300 bg-amber-50"}>
          <CardContent className="p-4 text-sm flex flex-wrap items-center gap-x-6 gap-y-1">
            {ingested ? (
              <>
                <span className="flex items-center gap-1 font-semibold text-green-700"><ShieldCheck className="h-4 w-4" /> Verified dataset</span>
                <span>Effective: <strong>{manifest?.effectiveDate}</strong></span>
                <span>Version: <strong>{manifest?.datasetVersion}</strong></span>
                <span>{manifest?.sectionCount} sections · {manifest?.diagnosticCodeCount} diagnostic codes</span>
                <span className="text-muted-foreground font-mono text-xs">sha256 {manifest?.checksum?.slice(0, 10)}…</span>
              </>
            ) : (
              <span className="flex items-center gap-2 text-amber-800"><AlertTriangle className="h-4 w-4" /> {manifest?.coverageNotice || "Dataset not yet verified in this build."}</span>
            )}
          </CardContent>
        </Card>

        {/* Search */}
        <Card>
          <CardHeader className="pb-3"><CardTitle className="text-lg flex items-center gap-2"><Search className="h-5 w-5 text-secondary" /> Search</CardTitle>
            <CardDescription>Try a section (e.g., 4.71a), a diagnostic code (e.g., 5003), or keywords (e.g., tinnitus, musculoskeletal).</CardDescription></CardHeader>
          <CardContent>
            <form onSubmit={(e) => { e.preventDefault(); doSearch(q); }} className="flex gap-2">
              <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search 38 C.F.R. Part 4…" />
              <Button type="submit" disabled={busy} className="bg-secondary text-secondary-foreground hover:bg-secondary/90">Search</Button>
            </form>

            {results && (
              <div className="mt-4 grid md:grid-cols-2 gap-4">
                <div>
                  <h3 className="font-semibold text-sm mb-2 flex items-center gap-1"><BookOpen className="h-4 w-4" /> Sections ({results.sections.length})</h3>
                  <div className="space-y-1">
                    {results.sections.length === 0 ? <p className="text-xs text-muted-foreground">No matching verified sections.</p> :
                      results.sections.slice(0, 50).map((s) => (
                        <button key={s.section} onClick={() => openSection(s.section)} className="block w-full text-left text-sm rounded-md border border-border px-3 py-2 hover:border-secondary hover:bg-secondary/5">
                          <span className="font-mono font-semibold">§ {s.section}</span> — {s.heading}
                        </button>
                      ))}
                  </div>
                </div>
                <div>
                  <h3 className="font-semibold text-sm mb-2">Diagnostic codes ({results.diagnosticCodes.length})</h3>
                  <div className="space-y-1">
                    {results.diagnosticCodes.length === 0 ? <p className="text-xs text-muted-foreground">No matching verified codes.</p> :
                      results.diagnosticCodes.slice(0, 50).map((d) => (
                        <button key={d.code} onClick={() => openDiagnostic(d.code)} className="block w-full text-left text-sm rounded-md border border-border px-3 py-2 hover:border-secondary hover:bg-secondary/5">
                          <span className="font-mono font-semibold">DC {d.code}</span> — {d.title}
                        </button>
                      ))}
                  </div>
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Detail */}
        {detail && (
          <Card>
            <CardContent className="p-5">
              {detail.payload.found && detail.payload.verified ? (
                detail.kind === "section" ? (
                  <div>
                    <h3 className="font-bold text-primary">§ {(detail.payload as SectionDetail).data!.section} — {(detail.payload as SectionDetail).data!.heading}</h3>
                    <p className="text-xs text-muted-foreground mt-1">Effective {(detail.payload as SectionDetail).data!.source.effectiveDate} · <a className="underline inline-flex items-center gap-0.5" href={(detail.payload as SectionDetail).data!.source.url} target="_blank" rel="noreferrer">official source <ExternalLink className="h-3 w-3" /></a></p>
                    <pre className="mt-3 whitespace-pre-wrap text-sm text-foreground max-h-[420px] overflow-auto bg-muted/30 rounded-md p-3" style={{ fontFamily: "Georgia, serif" }}>{(detail.payload as SectionDetail).data!.body || "(No body text captured.)"}</pre>
                  </div>
                ) : (
                  <div>
                    <h3 className="font-bold text-primary">Diagnostic Code {(detail.payload as DiagDetail).data!.code} — {(detail.payload as DiagDetail).data!.title}</h3>
                    <p className="text-sm mt-1">Governing section: <button className="underline font-mono" onClick={() => openSection((detail.payload as DiagDetail).data!.section)}>§ {(detail.payload as DiagDetail).data!.section}</button></p>
                    <p className="text-xs text-muted-foreground mt-1">Verified citation: <span className="font-semibold">38 C.F.R. § {(detail.payload as DiagDetail).data!.section}, Diagnostic Code {(detail.payload as DiagDetail).data!.code}</span> · Effective {(detail.payload as DiagDetail).data!.source.effectiveDate}</p>
                    <p className="text-xs text-muted-foreground mt-2">The full rating criteria appear in the governing section's text (open § {(detail.payload as DiagDetail).data!.section}).</p>
                  </div>
                )
              ) : (
                <div className="flex items-start gap-2 text-amber-800"><AlertTriangle className="h-4 w-4 mt-0.5" /><p className="text-sm">{detail.payload.notice}</p></div>
              )}
            </CardContent>
          </Card>
        )}

        <p className="text-xs text-muted-foreground">
          This reference library is for general education and is not legal or medical advice, not an official VA
          determination, and not an application of regulations to your individual records.
        </p>
      </div>
    </DashboardLayout>
  );
}
