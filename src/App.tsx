import { lazy, Suspense, useEffect } from "react";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import { Landing } from "./components/Landing";
import { LocaleProvider, useLocale } from "./lib/i18n";
import { NotFoundPage, PrivacyPage, RefundPage } from "./components/LegalPages";
import { TermsBanner } from "./components/TermsBanner";
import { FeatureFlagsProvider } from "./lib/feature-flags";
import { AuthProvider } from "./lib/session";
import { TurnstileField } from "./components/TurnstileField";

const Applications = lazy(() => import("./components/Applications").then((mod) => ({ default: mod.Applications })));
const AuthPage = lazy(() => import("./components/AuthPage").then((mod) => ({ default: mod.AuthPage })));
const Builder = lazy(() => import("./components/Builder").then((mod) => ({ default: mod.Builder })));
const CoverLetter = lazy(() => import("./components/CoverLetter").then((mod) => ({ default: mod.CoverLetter })));
const Dashboard = lazy(() => import("./components/Dashboard").then((mod) => ({ default: mod.Dashboard })));
const Faq = lazy(() => import("./components/Faq").then((mod) => ({ default: mod.Faq })));
const Insights = lazy(() => import("./components/Insights").then((mod) => ({ default: mod.Insights })));
const Jobs = lazy(() => import("./components/Jobs").then((mod) => ({ default: mod.Jobs })));
const MockInterview = lazy(() => import("./components/MockInterview").then((mod) => ({ default: mod.MockInterview })));
const ResignationLetter = lazy(() => import("./components/ResignationLetter").then((mod) => ({ default: mod.ResignationLetter })));
const Support = lazy(() => import("./components/Support").then((mod) => ({ default: mod.Support })));
const Toolkit = lazy(() => import("./components/Toolkit").then((mod) => ({ default: mod.Toolkit })));
const UaeGuide = lazy(() => import("./components/UaeGuide").then((mod) => ({ default: mod.UaeGuide })));
const AdminDashboard = lazy(() => import("./components/AdminDashboard").then((mod) => ({ default: mod.AdminDashboard })));
const OverstayGuide = lazy(() => import("./components/OverstayGuide").then((mod) => ({ default: mod.OverstayGuide })));
const Platinum = lazy(() => import("./components/Platinum").then((mod) => ({ default: mod.Platinum })));
const Terms = lazy(() => import("./components/Terms").then((mod) => ({ default: mod.Terms })));

const ROUTE_TITLES: Record<string, { en: string; ar: string }> = {
  "/": { en: "CV Gulf Pro — UAE CV Builder, Live Jobs & Career Platform", ar: "سي في جلف برو — منشئ السيرة والوظائف المباشرة" },
  "/builder": { en: "CV Builder | CV Gulf Pro", ar: "منشئ السيرة | سي في جلف برو" },
  "/cover-letter": { en: "Cover Letter | CV Gulf Pro", ar: "رسالة التغطية | سي في جلف برو" },
  "/resignation-letter": { en: "Resignation Letter | CV Gulf Pro", ar: "رسالة الاستقالة | سي في جلف برو" },
  "/insights": { en: "Salary Guide | CV Gulf Pro", ar: "دليل الرواتب | سي في جلف برو" },
  "/salary-guide": { en: "Salary Guide | CV Gulf Pro", ar: "دليل الرواتب | سي في جلف برو" },
  "/faq": { en: "FAQ | CV Gulf Pro", ar: "الأسئلة الشائعة | سي في جلف برو" },
  "/jobs": { en: "Live Gulf Jobs | CV Gulf Pro", ar: "وظائف الخليج المباشرة | سي في جلف برو" },
  "/support": { en: "Support | CV Gulf Pro", ar: "الدعم | سي في جلف برو" },
  "/uae-guide": { en: "UAE Relocation Guide | CV Gulf Pro", ar: "دليل الانتقال إلى الإمارات | سي في جلف برو" },
  "/dashboard": { en: "Dashboard | CV Gulf Pro", ar: "لوحة التحكم | سي في جلف برو" },
  "/toolkit": { en: "Free Job Toolkit | CV Gulf Pro", ar: "حقيبة البحث المجانية | سي في جلف برو" },
  "/applications": { en: "My Applications | CV Gulf Pro", ar: "طلباتي | سي في جلف برو" },
  "/mock-interview": { en: "Mock Interview | CV Gulf Pro", ar: "مقابلة تجريبية | سي في جلف برو" },
  "/auth": { en: "Sign in | CV Gulf Pro", ar: "تسجيل الدخول | سي في جلف برو" },
  "/login": { en: "Log in | CV Gulf Pro", ar: "تسجيل الدخول | سي في جلف برو" },
  "/signup": { en: "Sign up | CV Gulf Pro", ar: "إنشاء حساب | سي في جلف برو" },
  "/uae-overstay-fines": { en: "UAE Overstay Fines | CV Gulf Pro", ar: "غرامات تجاوز الإقامة | سي في جلف برو" },
  "/platinum": { en: "Platinum | CV Gulf Pro", ar: "بلاتينيوم | سي في جلف برو" },
  "/terms": { en: "Terms & Fair Use | CV Gulf Pro", ar: "الشروط والاستخدام العادل | سي في جلف برو" },
  "/privacy": { en: "Privacy Policy | CV Gulf Pro", ar: "سياسة الخصوصية | سي في جلف برو" },
  "/refund": { en: "Refund Policy | CV Gulf Pro", ar: "سياسة الاسترداد | سي في جلف برو" },
  "/admin": { en: "Admin | CV Gulf Pro", ar: "الإدارة | سي في جلف برو" },
};

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function DocumentTitle() {
  const { pathname } = useLocation();
  const { locale } = useLocale();
  useEffect(() => {
    const titles = ROUTE_TITLES[pathname] ?? { en: "Page not found | CV Gulf Pro", ar: "الصفحة غير موجودة | سي في جلف برو" };
    document.title = locale === "ar" ? titles.ar : titles.en;
  }, [pathname, locale]);
  return null;
}

function RouteFallback() {
  const jobs = typeof window !== "undefined" && window.location.pathname === "/jobs";
  if (jobs) {
    return (
      <div className="min-h-screen bg-sand-50" aria-busy="true">
        <div className="h-16 border-b border-border bg-background" />
        <div className="jobs-page-banner">
          <div className="min-h-[248px] bg-navy-950 lg:min-h-[272px]" />
        </div>
      </div>
    );
  }
  return (
    <div className="min-h-screen bg-sand-50" aria-busy="true">
      <div className="h-16 border-b border-border bg-background" />
      <div className="h-56 animate-pulse bg-navy-950/90" />
      <div className="mx-auto mt-8 max-w-6xl space-y-3 px-6">
        <div className="h-8 w-2/3 animate-pulse rounded bg-sand-200" />
        <div className="h-24 animate-pulse rounded-2xl bg-white" />
      </div>
    </div>
  );
}

function ToastHost() {
  const { dir } = useLocale();
  return <Toaster dir={dir} position="bottom-center" closeButton />;
}

export function App() {
  return (
    <LocaleProvider>
      <FeatureFlagsProvider>
      <AuthProvider>
      <BrowserRouter>
        <ScrollToTop />
        <DocumentTitle />
        <TermsBanner />
        <TurnstileField />
        <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/builder" element={<Builder />} />
          <Route path="/cover-letter" element={<CoverLetter />} />
          <Route path="/resignation-letter" element={<ResignationLetter />} />
          <Route path="/insights" element={<Insights />} />
          <Route path="/salary-guide" element={<Insights />} />
          <Route path="/faq" element={<Faq />} />
          <Route path="/jobs" element={<Jobs />} />
          <Route path="/support" element={<Support />} />
          <Route path="/uae-guide" element={<UaeGuide />} />
          <Route path="/dashboard" element={<Dashboard />} />
          <Route path="/toolkit" element={<Toolkit />} />
          <Route path="/applications" element={<Applications />} />
          <Route path="/mock-interview" element={<MockInterview />} />
          <Route path="/auth" element={<AuthPage />} />
          <Route path="/login" element={<AuthPage />} />
          <Route path="/signup" element={<AuthPage />} />
          <Route path="/uae-overstay-fines" element={<OverstayGuide />} />
          <Route path="/platinum" element={<Platinum />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="/privacy" element={<PrivacyPage />} />
          <Route path="/refund" element={<RefundPage />} />
          <Route path="/admin" element={<AdminDashboard />} />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
        </Suspense>
      </BrowserRouter>
      </AuthProvider>
      </FeatureFlagsProvider>
      <ToastHost />
    </LocaleProvider>
  );
}
