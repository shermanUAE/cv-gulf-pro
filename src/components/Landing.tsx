import { Link } from "react-router-dom";
import { HeroSlider } from "./HeroSlider";
import { Parallax } from "./Parallax";
import { SiteFooter, SiteHeader } from "./SiteHeader";
import { useLocale } from "../lib/i18n";
import { landingCopy } from "../lib/page-copy";
import { usePlatformStatus } from "../lib/platform-status";

export function Landing() {
  const { locale } = useLocale();
  const { whatsappConfigured } = usePlatformStatus();
  const copy = landingCopy(locale, whatsappConfigured);
  const showcases = [
    { id: "classic", name: locale === "ar" ? "كلاسيكي" : "Classic", image: "/images/template-classic.png", body: copy.classicBody },
    { id: "modern", name: locale === "ar" ? "عصري" : "Modern", image: "/images/template-modern.png", body: copy.modernBody },
    { id: "creative", name: locale === "ar" ? "إبداعي" : "Creative", image: "/images/template-creative.png", body: copy.creativeBody },
  ];
  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <section className="relative flex min-h-[560px] min-h-[calc(100svh-4rem)] w-full flex-col justify-center overflow-hidden bg-hero-background">
        <HeroSlider />
        <div className="relative flex w-full flex-col items-center justify-center px-6 py-16 text-center">
          <div className="mb-6 inline-flex items-center gap-2 rounded-full bg-white/10 px-3 py-1 text-[13px] font-medium text-sand-50 ring-1 ring-white/20">
            <span className="size-2 rounded-full bg-gold-600" />
            {copy.eyebrow}
          </div>
          <h1 className="max-w-5xl font-display text-5xl leading-[1.02] font-medium text-sand-50 drop-shadow-2xl md:text-7xl lg:text-8xl">
            <span>{copy.title}</span>
            <span className="mt-3 block text-2xl text-sand-50/90 md:text-3xl">{copy.subtitle}</span>
          </h1>
          <p className="mt-6 max-w-2xl text-lg text-sand-50/85 md:text-xl">{copy.lede}</p>
          <div className="mt-10 flex w-full max-w-md flex-col items-stretch justify-center gap-3 sm:max-w-none sm:flex-row">
            <Link to="/builder" className="rounded-xl bg-gold-600 px-7 py-4 text-center font-semibold text-navy-950 no-underline shadow-2xl ring-2 ring-gold-600/30 sm:min-w-56">{copy.start}</Link>
            <Link to="/signup" className="rounded-xl bg-white/10 px-7 py-4 text-center font-medium text-sand-50 no-underline ring-1 ring-white/25 sm:min-w-56">{copy.signup}</Link>
          </div>
        </div>
      </section>

      <section className="relative isolate overflow-hidden border-b border-navy-900/5 bg-sand-100 py-24 text-navy-900">
        <div className="relative mx-auto max-w-3xl px-6 text-center">
          <h2 className="font-display text-4xl font-medium">{copy.guideTitle}</h2>
          <p className="mt-4 text-navy-900/70">{copy.guideBody}</p>
          <Link to="/uae-guide" className="mt-8 inline-flex rounded-xl bg-gold-600 px-6 py-3 font-semibold text-navy-950 no-underline">{copy.guideCta}</Link>
        </div>
      </section>

      <section className="border-b border-navy-900/5 py-20">
        <div className="mx-auto grid max-w-7xl items-center gap-16 px-6 lg:grid-cols-[1fr_1.2fr]">
          <div>
            <div className="mb-8 inline-flex items-center gap-2 rounded-full bg-gold-600/10 px-3 py-1 text-[13px] font-medium text-gold-700">{copy.templatesEyebrow}</div>
            <h2 className="mb-8 font-display text-4xl leading-[1.05] font-medium lg:text-6xl">{copy.templatesTitle}</h2>
            <p className="mb-10 max-w-[48ch] text-lg leading-relaxed text-navy-900/70">{copy.templatesBody}</p>
            <div className="flex flex-wrap gap-4">
              <Link to="/builder" className="rounded-lg bg-gold-600 py-3 pr-5 pl-4 font-medium text-navy-950 no-underline ring-2 ring-gold-600/20">{copy.startBuilder}</Link>
              <a href="#templates" className="rounded-lg bg-sand-100 px-6 py-3 font-medium text-navy-900 no-underline ring-1 ring-black/5">{copy.viewGallery}</a>
            </div>
          </div>
          <div className="relative">
            <div className="rounded-2xl bg-navy-950 p-4 shadow-2xl ring-1 ring-black/20">
              <div className="flex aspect-[3/4] overflow-hidden rounded-lg bg-white shadow-inner">
                <div className="flex w-1/3 shrink-0 flex-col gap-6 border-r border-navy-900/5 bg-sand-50 p-3 sm:p-6">
                  <div className="grid aspect-square w-full place-items-center rounded-xl bg-sand-200"><span className="text-[8px] font-medium text-navy-900/40 uppercase">{copy.photo}</span></div>
                  <MiniField label={copy.visaLabel} value={copy.visaValue} />
                  <MiniField label={copy.nationalityLabel} value={copy.nationalityValue} />
                </div>
                <div className="min-w-0 flex-1 p-4 sm:p-8">
                  <div className="mb-2 h-6 w-full max-w-48 rounded-sm bg-navy-900/10" />
                  <div className="mb-8 h-3 w-full max-w-32 rounded-sm bg-gold-600/20" />
                  <div className="space-y-2"><div className="h-2 w-full rounded-full bg-navy-900/5" /><div className="h-2 w-full rounded-full bg-navy-900/5" /><div className="h-2 w-4/5 rounded-full bg-navy-900/5" /></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      <section className="overflow-hidden bg-white py-24">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-20 text-center">
            <h2 className="mb-4 font-display text-4xl font-medium">{copy.designedTitle}</h2>
            <p className="mx-auto max-w-[56ch] text-navy-900/60">{copy.designedBody}</p>
          </div>
          <div className="grid gap-8 md:grid-cols-3">
            <FeatureCard title={copy.visaCardTitle} body={copy.visaCardBody} />
            <FeatureCard title={copy.eidTitle} body={copy.eidBody} />
            <FeatureCard title={copy.coverTitle} body={copy.coverBody} />
          </div>
          <div className="mt-12 text-center">
            <Link to="/cover-letter" className="inline-flex rounded-xl bg-navy-900 px-6 py-3.5 text-sm font-semibold text-sand-50 no-underline">{copy.coverCta}</Link>
          </div>
        </div>
      </section>

      <section id="templates" className="bg-sand-100 py-24">
        <div className="mx-auto max-w-7xl px-6">
          <div className="mb-12 text-center">
            <h2 className="font-display text-4xl font-medium">{copy.galleryTitle}</h2>
            <p className="mx-auto mt-3 max-w-2xl text-navy-900/60">{copy.galleryBody}</p>
          </div>
          <div className="grid gap-8 md:grid-cols-3">
            {showcases.map((item) => <TemplateCard key={item.id} {...item} />)}
          </div>
        </div>
      </section>

      <section className="relative isolate overflow-hidden bg-navy-950 py-24 text-sand-50">
        <Parallax speed={0.35} className="pointer-events-none absolute inset-x-0 -top-20 h-[140%]">
          <img src="/images/dubai-difc-parallax.webp" alt="" width={960} height={540} loading="lazy" decoding="async" className="h-full w-full object-cover opacity-40" />
        </Parallax>
        <div className="absolute inset-0 bg-gradient-to-r from-black/80 via-navy-950/75 to-black/70" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-12 px-6 lg:grid-cols-2">
          <div>
            <h2 className="font-display text-4xl font-medium lg:text-5xl">{copy.insightsTitle}</h2>
            <p className="mt-4 max-w-xl text-sand-50/75">{copy.insightsBody}</p>
            <Link to="/insights" className="mt-8 inline-flex rounded-lg bg-sand-50 px-6 py-3 font-medium text-navy-900 no-underline">{copy.insightsCta}</Link>
          </div>
          <div className="rounded-2xl bg-white/10 p-6 ring-1 ring-white/15">
            <div className="text-[10px] font-semibold tracking-widest text-gold-500 uppercase">{copy.priceEyebrow}</div>
            <div className="font-display mt-2 text-5xl">AED 49</div>
            <p className="mt-2 text-sm text-sand-50/70">{copy.priceCharge}</p>
          </div>
        </div>
      </section>

      <section id="pricing" className="bg-navy-900 py-32 text-sand-50">
        <div className="mx-auto max-w-3xl px-6 text-center">
          <h2 className="mb-6 font-display text-5xl font-medium">{copy.pricingTitle}</h2>
          <p className="mb-10 text-lg text-sand-50/70">{copy.pricingBody}</p>
          <div className="mx-auto grid max-w-xl gap-3 text-start text-sm">
            {copy.pricingItems.map((item) => (
              <div key={item} className="rounded-xl bg-white/5 px-4 py-3 ring-1 ring-white/10">{item}</div>
            ))}
          </div>
          <Link to="/builder" className="mt-10 inline-flex rounded-xl bg-gold-600 px-10 py-4 font-medium text-navy-950 no-underline">{copy.start}</Link>
          <p className="mt-6 text-xs text-sand-50/40">{copy.pricingNote}</p>
        </div>
      </section>
      <SiteFooter />
    </div>
  );
}

function MiniField({ label, value }: { label: string; value: string }) {
  return <div className="space-y-1"><div className="text-[10px] font-semibold tracking-wider text-gold-700 uppercase">{label}</div><div className="text-xs font-medium">{value}</div></div>;
}
function FeatureCard({ title, body }: { title: string; body: string }) {
  return <div className="h-full space-y-4 rounded-2xl bg-sand-50 p-8 ring-1 ring-black/5"><h3 className="text-lg font-medium">{title}</h3><p className="text-sm leading-relaxed text-navy-900/60">{body}</p></div>;
}
function TemplateCard({ id, name, image, body }: { id: string; name: string; image: string; body: string }) {
  return (
    <Link to={`/builder?template=${id}`} className="group flex h-full flex-col rounded-2xl bg-white p-4 text-navy-900 no-underline shadow-sm ring-1 ring-black/5">
      <img src={image} alt={`${name} CV preview`} width={720} height={960} loading="lazy" decoding="async" className="aspect-[3/4] w-full rounded-xl object-cover object-top ring-1 ring-black/5" />
      <h3 className="font-display mt-4 text-2xl">{name}</h3>
      <p className="mt-2 flex-1 text-sm leading-relaxed text-navy-900/65">{body}</p>
    </Link>
  );
}
