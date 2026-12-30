import { Link } from "react-router-dom";
import { SiteFooter, SiteHeader } from "./SiteHeader";
import { useLocale } from "../lib/i18n";

export function ComingSoon({ title, titleAr }: { title: string; titleAr: string }) {
  const { locale } = useLocale();
  const heading = locale === "ar" ? titleAr : title;
  const lede = locale === "ar" ? "هذه الصفحة قيد الإعداد. عد لاحقًا أو ارجع إلى الصفحة الرئيسية." : "This page is coming soon. Check back later or return home.";
  const home = locale === "ar" ? "الصفحة الرئيسية" : "Back to home";
  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <main className="mx-auto max-w-xl px-6 py-24 text-center">
        <p className="text-[11px] font-semibold tracking-widest text-gold-700 uppercase">{locale === "ar" ? "قريبًا" : "Coming soon"}</p>
        <h1 className="font-display mt-3 text-4xl font-medium md:text-5xl">{heading}</h1>
        <p className="mt-4 text-navy-900/75">{lede}</p>
        <Link to="/" className="mt-8 inline-flex min-h-11 items-center rounded-xl bg-navy-900 px-6 py-3 text-sm font-semibold text-sand-50 no-underline">
          {home}
        </Link>
      </main>
      <SiteFooter />
    </div>
  );
}
