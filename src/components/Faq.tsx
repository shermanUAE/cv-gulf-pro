import { useState } from "react";
import { SiteFooter, SiteHeader } from "./SiteHeader";
import { Button } from "./ui/button";
import { useLocale } from "../lib/i18n";
import { faqCopy } from "../lib/page-copy";
import { usePlatformStatus } from "../lib/platform-status";

export function Faq() {
  const { locale } = useLocale();
  const { whatsappConfigured } = usePlatformStatus();
  const copy = faqCopy(locale, whatsappConfigured);
  const [open, setOpen] = useState<number | null>(0);
  const [query, setQuery] = useState("");
  const shown = copy.items.filter((item) => `${item.q} ${item.a}`.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <section className="mx-auto max-w-3xl px-6 py-16">
        <div className="mb-12 text-center">
          <div className="mb-6 inline-flex rounded-full bg-gold-600/10 px-3 py-1 text-[13px] font-medium text-gold-700">{copy.eyebrow}</div>
          <h1 className="mb-4 font-display text-5xl leading-tight font-medium">{copy.title}</h1>
          <p className="text-navy-900/60">{copy.lede}</p>
          <input className="control mt-6" aria-label={copy.search} placeholder={copy.search} value={query} onChange={(event) => setQuery(event.target.value)} />
        </div>
        <div className="space-y-3">
          {shown.map((item) => {
            const index = copy.items.indexOf(item);
            return (
              <div key={item.q} className="overflow-hidden rounded-2xl bg-white ring-1 ring-black/5">
                <Button onClick={() => setOpen(open === index ? null : index)} aria-expanded={open === index} variant="ghost" className="h-auto w-full justify-between px-6 py-5 text-start whitespace-normal">
                  <span className="font-medium">{item.q}</span>
                  <span className="text-2xl text-gold-700">{open === index ? "–" : "+"}</span>
                </Button>
                {open === index && <div className="border-t border-navy-900/5 px-6 pt-4 pb-6 text-sm leading-relaxed text-navy-900/70">{item.a}</div>}
              </div>
            );
          })}
        </div>
      </section>
      <SiteFooter />
    </div>
  );
}
