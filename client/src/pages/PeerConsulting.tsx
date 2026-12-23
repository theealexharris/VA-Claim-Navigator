import { MarketingShell, PageHero, Section, Disclosure } from "@/components/marketing/MarketingShell";
import { Button } from "@/components/ui/button";
import { Check, X } from "lucide-react";

/* Peer-to-Peer Consulting service page (Phase A item 12).
   IMPORTANT: no prices displayed and NO checkout/purchase is activated. The offer is
   informational; interested veterans request information only. Excluded regulated
   activities are stated explicitly. */

const INCLUDED = [
  "Independent veteran-to-veteran educational support",
  "General educational resources",
  "Non-clinical peer support",
  "General process education",
  "Orientation to permitted software functionality",
];
const EXCLUDED = [
  "Official VA form preparation",
  "Claims processing or submission",
  "Individualized legal advice",
  "Representation before the VA",
  "Claim-specific document preparation or editing",
  "Individualized claims recommendations",
  "Medical diagnosis or medical opinions",
];

export default function PeerConsulting() {
  return (
    <MarketingShell>
      <PageHero
        eyebrow="Peer-to-Peer Consulting"
        title="Veteran-to-Veteran"
        accent="Educational Support"
        subtitle="Independent, non-clinical peer support and general process education — provided veteran-to-veteran. This is educational support, not legal representation or claims preparation."
        ctas={[{ label: "Request Information", href: "/book-consultation" }]}
      />

      <Section title="What peer consulting includes">
        <div className="grid gap-6 md:grid-cols-2 max-w-4xl mx-auto">
          <div className="rounded-xl border border-green-200 bg-green-50/50 p-6">
            <h3 className="font-serif font-bold text-lg text-primary mb-3">Included</h3>
            <ul className="space-y-2">
              {INCLUDED.map((t) => <li key={t} className="flex items-start gap-2 text-sm"><Check className="h-4 w-4 text-green-600 mt-0.5 flex-shrink-0" />{t}</li>)}
            </ul>
          </div>
          <div className="rounded-xl border border-red-200 bg-red-50/40 p-6">
            <h3 className="font-serif font-bold text-lg text-primary mb-3">Expressly excluded</h3>
            <ul className="space-y-2">
              {EXCLUDED.map((t) => <li key={t} className="flex items-start gap-2 text-sm"><X className="h-4 w-4 text-red-500 mt-0.5 flex-shrink-0" />{t}</li>)}
            </ul>
          </div>
        </div>
      </Section>

      <Section tone="soft" title="Availability">
        <div className="max-w-2xl mx-auto text-center">
          <p className="text-muted-foreground mb-4">
            This service is offered under a written Statement of Work and Client Acknowledgment. It is a fixed,
            one-time educational engagement with no contingency fees and no percentage of any benefit.
          </p>
          <div className="rounded-lg border-2 border-secondary/40 bg-secondary/5 px-5 py-4 inline-block">
            <p className="font-semibold text-primary">Not yet available for online purchase.</p>
            <p className="text-sm text-muted-foreground">Pricing and checkout are managed separately and are not activated here. Request information to learn more.</p>
          </div>
          <div className="mt-6">
            <a href="/book-consultation"><Button className="bg-secondary text-secondary-foreground hover:bg-secondary/90">Request Information</Button></a>
          </div>
          <p className="mt-4 text-xs text-muted-foreground">
            See the <a className="underline" href="/legal">Legal &amp; Compliance Center</a> for the draft Statement of Work and Client Acknowledgment Agreement.
          </p>
        </div>
      </Section>

      <Disclosure />
    </MarketingShell>
  );
}
