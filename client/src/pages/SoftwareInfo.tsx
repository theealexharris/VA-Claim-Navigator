import { MarketingShell, PageHero, Section, FeatureGrid, Disclosure } from "@/components/marketing/MarketingShell";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";
import { Check } from "lucide-react";

/* Self-service software information page (Phase A item 11).
   NO prices shown and NO checkout — pricing/checkout are managed separately. */

export default function SoftwareInfo() {
  return (
    <MarketingShell>
      <PageHero
        eyebrow="Self-Service Software"
        title="VA Claim Navigator"
        accent="Software"
        subtitle="A guided, self-service tool that helps you turn your own answers into a structured personal narrative and an organized document index — your information, under your control."
        ctas={[{ label: "See a Demo", href: "/education", }, { label: "Create Your Narrative", href: "/dashboard/narrative", variant: "ghost" }]}
      />

      <Section title="What the software does" subtitle="You answer guided questions; the software helps you organize and format — it does not make legal or medical determinations.">
        <FeatureGrid items={[
          { title: "Guided personal narrative", body: "Step-by-step questions build a neutral, user-authored narrative (Sections I–IX). You review and edit everything." },
          { title: "Dynamic Master Evidence Index", body: "Add your documents; exhibits are lettered automatically (A–Z, A1–Z1…) with page references validated against each file." },
          { title: "Microsoft Word & PDF export", body: "Export a clean, professionally formatted document. Export is enabled only after you review and confirm your content." },
          { title: "Regulatory reference library", body: "Search the verified 38 C.F.R. Part 4 for general educational reference while you work." },
          { title: "You stay in control", body: "Your data lives in your session and is not retained on our servers; you can delete it at any time." },
          { title: "No external claims submission", body: "The software organizes your information. It does not file forms or communicate with the VA on your behalf." },
        ]} />
      </Section>

      <Section tone="soft" title="What you walk away with">
        <ul className="max-w-2xl mx-auto space-y-3">
          {[
            "A structured Personal Military Service Narrative (Sections I–IX)",
            "An organized, automatically-lettered document/exhibit index",
            "Editable preview with verification before export",
            "Word (.docx) and PDF downloads you own and control",
          ].map((t) => (
            <li key={t} className="flex items-start gap-3 rounded-lg border border-border bg-white px-4 py-3">
              <Check className="h-5 w-5 text-green-600 flex-shrink-0 mt-0.5" /><span className="text-foreground">{t}</span>
            </li>
          ))}
        </ul>
        <div className="text-center mt-8">
          <p className="text-sm text-muted-foreground mb-4">Pricing and purchase are handled separately. This page is informational only.</p>
          <Link href="/dashboard/narrative"><Button className="bg-secondary text-secondary-foreground hover:bg-secondary/90">Open the Narrative Builder</Button></Link>
        </div>
      </Section>

      <Disclosure />
    </MarketingShell>
  );
}
