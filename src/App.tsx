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

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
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
        <TermsBanner />
        <TurnstileField />
        <Suspense fallback={<div className="min-h-screen bg-sand-50" />}>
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
