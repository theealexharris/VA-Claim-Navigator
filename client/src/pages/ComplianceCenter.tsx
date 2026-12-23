import { MarketingShell, PageHero, Disclosure } from "@/components/marketing/MarketingShell";
import { AlertTriangle, FileText } from "lucide-react";

/* Legal & Compliance Center (Phase A items 13, 14). All documents are DRAFTS requiring
   owner and qualified legal-counsel review before they are relied upon. No representation
   of legal compliance is made here. */

const DOCS: { title: string; summary: string }[] = [
  { title: "Terms and Conditions", summary: "The terms governing use of the website and services." },
  { title: "Software License Agreement", summary: "License terms for the self-service software (single-use access; user-controlled information)." },
  { title: "Privacy Policy", summary: "What information is collected, how it is used, and your choices." },
  { title: "Automated Technology Disclosure", summary: "How automated technology is used in processing, and its limits." },
  { title: "Non-Attorney Disclaimer", summary: "The platform is not a law firm and does not provide legal advice or representation." },
  { title: "Accreditation Disclosure", summary: "The platform is independent and non-accredited; it does not act as an accredited representative." },
  { title: "Government Non-Affiliation Notice", summary: "Not affiliated with, endorsed by, or approved by the U.S. Department of Veterans Affairs." },
  { title: "Payment and Refund Policy", summary: "Payment terms and refund provisions (configured separately)." },
  { title: "Data Retention and Deletion Policy", summary: "Temporary processing, session expiration, and deletion controls." },
  { title: "Acceptable Use Policy", summary: "Permitted and prohibited uses of the platform." },
  { title: "Client Acknowledgment Agreement", summary: "Client acknowledgment of scope, limitations, and independence (for consulting)." },
  { title: "Peer-to-Peer Consulting Statement of Work", summary: "Independent educational scope, excluded regulated activities, fixed fee, no contingency, signatures." },
];

export default function ComplianceCenter() {
  return (
    <MarketingShell>
      <PageHero
        eyebrow="Legal & Compliance"
        title="Legal &"
        accent="Compliance Center"
        subtitle="Our policies and agreements in one place. These documents are drafts provided for transparency and are being finalized."
      />

      <div className="container mx-auto px-4 py-10 max-w-5xl">
        <div className="rounded-lg border-2 border-amber-400 bg-amber-50 p-4 mb-8 flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-amber-700 flex-shrink-0 mt-0.5" />
          <p className="text-sm text-amber-900">
            <strong>DRAFT — pending review.</strong> All documents below are drafts requiring review and
            approval by the owner and qualified legal counsel before they are relied upon. Nothing here is a
            representation of legal compliance.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-2">
          {DOCS.map((d) => (
            <div key={d.title} className="rounded-xl border border-border bg-white p-5">
              <div className="flex items-center gap-2 mb-1">
                <FileText className="h-4 w-4 text-secondary" />
                <h3 className="font-semibold text-primary">{d.title}</h3>
                <span className="ml-auto text-[10px] font-bold uppercase tracking-wider text-amber-700 bg-amber-100 px-2 py-0.5 rounded">Draft</span>
              </div>
              <p className="text-sm text-muted-foreground">{d.summary}</p>
            </div>
          ))}
        </div>

        <div className="mt-10 rounded-xl border border-border bg-muted/30 p-6">
          <h3 className="font-serif font-bold text-lg text-primary mb-2">Statement of Work & Client Acknowledgment</h3>
          <p className="text-sm text-muted-foreground">
            The Peer-to-Peer Consulting engagement is governed by a written Statement of Work and a Client
            Acknowledgment Agreement. These identify the parties, define an independent educational scope,
            expressly exclude regulated activities (no VA form preparation, filing, representation, legal advice,
            or medical opinions), state a fixed fee with no contingency or benefits-based compensation, include
            non-attorney and non-accreditation disclosures and government non-affiliation, address privacy and
            information handling, disclaim guarantees, and provide termination, refund, governing law, and
            client/consultant signature fields. Consultation dates, duration, and deliverables are configurable.
            <span className="block mt-2"><strong>These remain drafts until approved.</strong></span>
          </p>
        </div>
      </div>

      <Disclosure />
    </MarketingShell>
  );
}
