import { ReactNode } from "react";
import { Link } from "wouter";
import { Navbar } from "@/components/layout/Navbar";
import { Footer } from "@/components/layout/Footer";
import { Button } from "@/components/ui/button";

/* Shared building blocks for customer-facing marketing/info pages.
   Brand system: navy primary, charcoal neutral, white/light-gray, muted gold accent. */

export function MarketingShell({ children }: { children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background flex flex-col">
      <Navbar />
      <main id="main-content" className="flex-1">{children}</main>
      <Footer />
    </div>
  );
}

export function PageHero({
  eyebrow, title, accent, subtitle, ctas,
}: { eyebrow?: string; title: string; accent?: string; subtitle?: string; ctas?: { label: string; href: string; variant?: "gold" | "ghost" }[] }) {
  return (
    <section className="bg-gradient-to-br from-primary to-primary/85 text-white">
      <div className="container mx-auto px-4 py-16 md:py-20 max-w-5xl">
        {eyebrow && <p className="text-sm font-bold uppercase tracking-widest text-[#e4ca79] mb-3">{eyebrow}</p>}
        <h1 className="font-serif font-bold text-3xl md:text-5xl leading-tight">
          {title} {accent && <span className="text-secondary">{accent}</span>}
        </h1>
        {subtitle && <p className="mt-4 text-lg text-white/80 max-w-2xl leading-relaxed">{subtitle}</p>}
        {ctas && ctas.length > 0 && (
          <div className="mt-7 flex flex-wrap gap-3">
            {ctas.map((c) => (
              <Link key={c.label} href={c.href}>
                <Button
                  size="lg"
                  className={c.variant === "ghost"
                    ? "h-12 px-7 border-2 border-white/40 bg-transparent text-white hover:bg-white/10 hover:text-white"
                    : "h-12 px-7 font-bold bg-secondary text-secondary-foreground hover:bg-secondary/90"}
                >
                  {c.label}
                </Button>
              </Link>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

export function Section({ title, subtitle, children, tone = "white" }: { title?: string; subtitle?: string; children: ReactNode; tone?: "white" | "soft" }) {
  return (
    <section className={tone === "soft" ? "bg-muted/30" : "bg-white"}>
      <div className="container mx-auto px-4 py-14 md:py-16 max-w-5xl">
        {title && <h2 className="font-serif font-bold text-2xl md:text-3xl text-primary text-center">{title}</h2>}
        {subtitle && <p className="text-muted-foreground text-center max-w-2xl mx-auto mt-3 mb-8">{subtitle}</p>}
        {children}
      </div>
    </section>
  );
}

export function FeatureGrid({ items }: { items: { title: string; body: string }[] }) {
  return (
    <div className="grid gap-5 md:grid-cols-3">
      {items.map((it) => (
        <div key={it.title} className="rounded-xl border border-border bg-white p-6 shadow-sm">
          <h3 className="font-serif font-bold text-lg text-primary mb-2">{it.title}</h3>
          <p className="text-sm text-muted-foreground leading-relaxed">{it.body}</p>
        </div>
      ))}
    </div>
  );
}

/** Reusable, prominent government non-affiliation + non-advice disclosure. */
export function Disclosure() {
  return (
    <div className="border-t border-border bg-muted/30">
      <div className="container mx-auto px-4 py-6 max-w-4xl text-center">
        <p className="text-xs text-muted-foreground leading-relaxed">
          VA Claim Navigator is an independent private software platform and is not affiliated with,
          endorsed by, or approved by the U.S. Department of Veterans Affairs. It does not provide legal
          or medical advice, does not complete or submit VA forms, and does not guarantee any rating,
          decision, or benefit outcome. You review and control your own information.
        </p>
      </div>
    </div>
  );
}
