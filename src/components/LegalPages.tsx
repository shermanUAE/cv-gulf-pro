import { useEffect } from "react";
import { Link } from "react-router-dom";
import { PhotoBanner, SiteFooter, SiteHeader } from "./SiteHeader";
import { useLocale } from "../lib/i18n";
import { legalCopy } from "../lib/ui-copy";
import { SUPPORT_EMAIL } from "../lib/plan-config";

function DraftBanner({ text }: { text: string }) {
  return (
    <p role="status" className="rounded-xl border border-gold-600/40 bg-gold-600/10 px-4 py-3 text-sm font-semibold text-navy-900">
      {text}
    </p>
  );
}

export function PrivacyPage() {
  const { locale } = useLocale();
  const copy = legalCopy(locale);
  const ar = locale === "ar";
  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <PhotoBanner image="/images/dubai-difc-parallax.jpg" title={copy.privacyTitle} lede={copy.privacyLede} />
      <main className="mx-auto max-w-3xl space-y-6 px-6 py-10">
        <DraftBanner text={copy.draft} />
        <section className="space-y-3 text-sm leading-relaxed text-navy-900/80">
          <h2 className="font-display text-2xl text-navy-900">{ar ? "ما الذي نجمعه" : "What we collect"}</h2>
          <p>{ar ? "نجمع بيانات الحساب مثل الاسم والبريد، ومسودات السيرة التي تحفظها، وسجلات الدفع اللازمة لتفعيل الوصول مدى الحياة." : "We collect account details such as name and email, CV drafts you save, and payment records needed to activate Lifetime Access."}</p>
          <h2 className="font-display text-2xl text-navy-900">{ar ? "كيف نستخدم البيانات" : "How we use data"}</h2>
          <p>{ar ? "نستخدم البيانات لتشغيل الحساب والتنزيلات والدعم ومنع الإساءة. لا نبيع بياناتك." : "We use data to run accounts, downloads, support, and abuse prevention. We do not sell your data."}</p>
          <h2 className="font-display text-2xl text-navy-900">{ar ? "التواصل" : "Contact"}</h2>
          <p>{ar ? `لأسئلة الخصوصية راسل ${SUPPORT_EMAIL}.` : `For privacy questions, email ${SUPPORT_EMAIL}.`}</p>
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
        <DraftBanner text={copy.draft} />
        <section className="space-y-3 text-sm leading-relaxed text-navy-900/80">
          <h2 className="font-display text-2xl text-navy-900">{locale === "ar" ? "ضمان ١٤ يومًا" : "14-day guarantee"}</h2>
          <p>{copy.refundBody}</p>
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
