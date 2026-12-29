import { useEffect } from "react";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { Toaster } from "sonner";
import { Applications } from "./components/Applications";
import { AuthPage } from "./components/AuthPage";
import { Builder } from "./components/Builder";
import { CoverLetter } from "./components/CoverLetter";
import { Dashboard } from "./components/Dashboard";
import { Faq } from "./components/Faq";
import { Insights } from "./components/Insights";
import { Jobs } from "./components/Jobs";
import { Landing } from "./components/Landing";
import { MockInterview } from "./components/MockInterview";
import { ResignationLetter } from "./components/ResignationLetter";
import { Support } from "./components/Support";
import { Toolkit } from "./components/Toolkit";
import { UaeGuide } from "./components/UaeGuide";
import { LocaleProvider, useLocale } from "./lib/i18n";
import { AdminDashboard } from "./components/AdminDashboard";
import { OverstayGuide } from "./components/OverstayGuide";
import { Platinum } from "./components/Platinum";
import { Terms } from "./components/Terms";
import { NotFoundPage, PrivacyPage, RefundPage } from "./components/LegalPages";
import { TermsBanner } from "./components/TermsBanner";
import { FeatureFlagsProvider } from "./lib/feature-flags";
import { AuthProvider } from "./lib/session";
import { TurnstileField } from "./components/TurnstileField";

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
      </BrowserRouter>
      </AuthProvider>
      </FeatureFlagsProvider>
      <ToastHost />
    </LocaleProvider>
  );
}
