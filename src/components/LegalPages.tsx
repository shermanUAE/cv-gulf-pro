import { useEffect } from "react";
import { Link } from "react-router-dom";
import { PhotoBanner, SiteFooter, SiteHeader } from "./SiteHeader";
import { useLocale } from "../lib/i18n";
import { legalCopy } from "../lib/ui-copy";

export function PrivacyPage() {
  const { locale } = useLocale();
  const copy = legalCopy(locale);
  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <PhotoBanner image="/images/dubai-difc-parallax.jpg" title={copy.privacyTitle} lede={copy.privacyLede} />
      <main className="mx-auto max-w-3xl space-y-6 px-6 py-10">
        <section className="space-y-3 text-sm leading-relaxed text-navy-900/80">
          <h2 className="font-display text-2xl text-navy-900">{copy.privacyCollectTitle}</h2>
          <p>{copy.privacyCollectBody}</p>
          <h2 className="font-display text-2xl text-navy-900">{copy.privacyUseTitle}</h2>
          <p>{copy.privacyUseBody}</p>
          <h2 className="font-display text-2xl text-navy-900">{copy.privacyAiTitle}</h2>
          <p>{copy.privacyAiBody}</p>
          <h2 className="font-display text-2xl text-navy-900">{copy.privacyPayTitle}</h2>
          <p>{copy.privacyPayBody}</p>
          <h2 className="font-display text-2xl text-navy-900">{copy.privacyWhatsappTitle}</h2>
          <p>{copy.privacyWhatsappBody}</p>
          <h2 className="font-display text-2xl text-navy-900">{copy.privacyRetentionTitle}</h2>
          <p>{copy.privacyRetentionBody}</p>
          <h2 className="font-display text-2xl text-navy-900">{copy.privacyRightsTitle}</h2>
          <p>{copy.privacyRightsBody}</p>
          <h2 className="font-display text-2xl text-navy-900">{copy.privacyContactTitle}</h2>
          <p>{copy.privacyContactBody}</p>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

export function RefundPage() {
  const { locale } = useLocale();
  const copy = legalCopy(locale);
  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <PhotoBanner image="/images/dubai-difc-parallax.jpg" title={copy.refundTitle} lede={copy.refundLede} />
      <main className="mx-auto max-w-3xl space-y-6 px-6 py-10">
        <section className="space-y-3 text-sm leading-relaxed text-navy-900/80">
          <h2 className="font-display text-2xl text-navy-900">{copy.refundGuaranteeTitle}</h2>
          <p>{copy.refundBody}</p>
          <h2 className="font-display text-2xl text-navy-900">{copy.refundHowTitle}</h2>
          <p>{copy.refundHowBody}</p>
          <h2 className="font-display text-2xl text-navy-900">{copy.refundTimingTitle}</h2>
          <p>{copy.refundTimingBody}</p>
          <p>
            <Link to="/support" className="font-semibold text-gold-700 underline">{locale === "ar" ? "صفحة الدعم" : "Support page"}</Link>
          </p>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}

export function NotFoundPage() {
  const { locale } = useLocale();
  const copy = legalCopy(locale);
  useEffect(() => {
    document.title = `${copy.notFoundTitle} — CV Gulf Pro`;
  }, [copy.notFoundTitle]);
  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <main className="mx-auto max-w-xl px-6 py-24 text-center">
        <p className="text-[11px] font-semibold tracking-widest text-gold-700 uppercase">404</p>
        <h1 className="font-display mt-3 text-5xl font-medium">{copy.notFoundTitle}</h1>
        <p className="mt-4 text-navy-900/75">{copy.notFoundBody}</p>
        <Link to="/" className="mt-8 inline-flex min-h-11 items-center rounded-xl bg-navy-900 px-6 py-3 text-sm font-semibold text-sand-50 no-underline">{copy.home}</Link>
      </main>
      <SiteFooter />
    </div>
  );
}
