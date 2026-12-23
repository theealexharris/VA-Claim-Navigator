import { MarketingShell, PageHero, Section, FeatureGrid, Disclosure } from "@/components/marketing/MarketingShell";
import { Link } from "wouter";
import { Button } from "@/components/ui/button";

/* Free Veteran Education and Resource Center (Phase A item 10). Free, public,
   educational only. Links to the verified Regulatory Reference Library. */

export default function EducationCenter() {
  return (
    <MarketingShell>
      <PageHero
        eyebrow="Free Resource Center"
        title="Veteran Education &"
        accent="Resource Center"
        subtitle="Free, general education about the VA disability process and publicly available resources — so you can understand the landscape and organize your own information with less overwhelm."
        ctas={[
          { label: "Search the Regulatory Library", href: "/dashboard/regulatory" },
          { label: "View Software Demo", href: "/software", variant: "ghost" },
        ]}
      />

      <Section title="What's inside — all free" subtitle="General education and publicly available resources. No purchase required.">
        <FeatureGrid items={[
          { title: "VA disability process education", body: "Plain-language overviews of how the VA disability process generally works, common terms, and what to expect." },
          { title: "38 C.F.R. Part 4 Reference Library", body: "Search the official Schedule for Rating Disabilities by section, diagnostic code, or keyword — verified against the official source." },
          { title: "Information organization checklist", body: "A general checklist to help you gather and organize your own records and personal information." },
          { title: "Educational webinar", body: "An introductory session covering the process and how the self-service software can help you organize information." },
          { title: "Software demonstration", body: "See how the guided narrative builder and Master Evidence Index work, using synthetic sample records." },
          { title: "Trusted public links", body: "Pointers to publicly available government resources so you can read primary sources yourself." },
        ]} />
      </Section>

      <Section tone="soft" title="Start with what's free">
        <div className="text-center">
          <p className="text-muted-foreground max-w-2xl mx-auto mb-6">
            Explore the resources above at no cost. When you're ready, the self-service software helps you
            turn your own answers into an organized personal narrative and document index.
          </p>
          <div className="flex flex-wrap gap-3 justify-center">
            <Link href="/dashboard/regulatory"><Button className="bg-secondary text-secondary-foreground hover:bg-secondary/90">Open Regulatory Library</Button></Link>
            <Link href="/software"><Button variant="outline">Learn about the software</Button></Link>
          </div>
        </div>
      </Section>

      <Disclosure />
    </MarketingShell>
  );
}
