import { PhotoBanner, SiteFooter, SiteHeader } from "./SiteHeader";
import { DEFAULT_PLAN_CONFIG } from "../lib/plan-config";
import { useLocale } from "../lib/i18n";
import { termsCopy } from "../lib/page-copy";

export function Terms() {
  const { locale } = useLocale();
  const copy = termsCopy(locale, DEFAULT_PLAN_CONFIG);
  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <PhotoBanner
        image="/images/dubai-difc-parallax.jpg"
        title={copy.title}
        lede={copy.lede}
      />

      <main className="mx-auto max-w-4xl space-y-8 px-6 py-10">
        <section className="rounded-2xl border border-gold-600/40 bg-white p-6 shadow-xs">
          <h2 className="font-display text-2xl font-medium">{copy.summaryTitle}</h2>
          <p className="mt-2 text-sm text-navy-900/75">{copy.summaryBody}</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-sand-50 p-4 text-xs">
              <p className="font-semibold text-navy-900">{copy.memberTitle}</p>
              <p className="mt-1 text-navy-900/75">{copy.memberBody}</p>
            </div>
            <div className="rounded-xl bg-sand-50 p-4 text-xs">
              <p className="font-semibold text-navy-900">{copy.dailyTitle}</p>
              <p className="mt-1 text-navy-900/75">{copy.dailyBody}</p>
            </div>
            <div className="rounded-xl bg-sand-50 p-4 text-xs">
              <p className="font-semibold text-navy-900">{copy.addonTitle}</p>
              <p className="mt-1 text-navy-900/75">{copy.addonBody}</p>
            </div>
            <div className="rounded-xl bg-sand-50 p-4 text-xs">
              <p className="font-semibold text-navy-900">{copy.lifetimeTitle}</p>
              <p className="mt-1 text-navy-900/75">{copy.lifetimeBody}</p>
            </div>
          </div>
        </section>

        <section className="space-y-6 rounded-2xl border border-navy-900/10 bg-white p-8 text-sm leading-relaxed text-navy-900/80">
          <div>
            <h3 className="font-display text-lg font-medium text-navy-900">{copy.s1Title}</h3>
            <p className="mt-1">{copy.s1Body}</p>
          </div>
          <div>
            <h3 className="font-display text-lg font-medium text-navy-900">{copy.s2Title}</h3>
            <p className="mt-1">{copy.s2Body}</p>
          </div>
          <div>
            <h3 className="font-display text-lg font-medium text-navy-900">{copy.s3Title}</h3>
            <p className="mt-1">{copy.s3Body}</p>
          </div>
          <div>
            <h3 className="font-display text-lg font-medium text-navy-900">{copy.s4Title}</h3>
            <p className="mt-1">{copy.s4Body}</p>
          </div>
          <div>
            <h3 className="font-display text-lg font-medium text-navy-900">{copy.s5Title}</h3>
            <p className="mt-1">{copy.s5Body}</p>
          </div>
          <div>
            <h3 className="font-display text-lg font-medium text-navy-900">{copy.s6Title}</h3>
            <p className="mt-1">{copy.s6Body}</p>
          </div>
          <div className="rounded-xl border border-amber-500/40 bg-amber-50 p-4 text-xs text-amber-950">
            <h3 className="font-semibold">{copy.s7Title}</h3>
            <p className="mt-1">{copy.s7Body}</p>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
