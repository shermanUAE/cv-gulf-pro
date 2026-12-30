import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { PhotoBanner, SiteFooter, SiteHeader } from "./SiteHeader";
import { TERMS_VERSION } from "../lib/plan-config";
import { useAuth } from "../lib/session";
import { TurnstileField } from "./TurnstileField";
import { turnstileHeaders } from "../lib/turnstile";
import { useLocale } from "../lib/i18n";
import { authCopy } from "../lib/ui-copy";

const input = "w-full rounded-lg border border-navy-900/10 bg-white px-3 py-2.5 text-sm outline-none focus:ring-2 focus:ring-gold-600";

export function AuthPage() {
  const { locale } = useLocale();
  const copy = authCopy(locale);
  const { pathname, search } = useLocation();
  const nextParam = new URLSearchParams(search).get("next") ?? "";
  const next = /^\/(?!\/)[a-z0-9\-/]*$/i.test(nextParam) ? nextParam : "/builder";
  const navigate = useNavigate();
  const auth = useAuth();
  const resetToken = new URLSearchParams(search).get("reset") ?? "";
  const verified = new URLSearchParams(search).get("verified") === "1";
  const verifyFailed = new URLSearchParams(search).get("verify") === "invalid";
  const [tab, setTab] = useState<"login" | "signup" | "forgot" | "reset">(resetToken ? "reset" : pathname === "/login" ? "login" : "signup");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const verifyToken = new URLSearchParams(search).get("token") ?? "";

  async function verifyFromLink() {
    if (!verifyToken) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(`/api/auth/verify?token=${encodeURIComponent(verifyToken)}`, { credentials: "include" });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || copy.invalidLink);
      await auth.refresh();
      setNotice(copy.verifiedContinue);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : copy.retry);
    } finally {
      setBusy(false);
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (tab === "signup") {
        if (!termsAccepted) throw new Error(copy.termsRequired);
        const created = await auth.signup({ name, email, password, locale });
        await fetch("/api/usage/terms-accept", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ termsVersion: TERMS_VERSION }),
        }).catch(() => undefined);
        setNotice(created.verificationEmailSent === false ? copy.emailFailed : copy.checkEmail);
        return;
      }
      else if (tab === "forgot") {
        const response = await fetch("/api/auth/forgot-password", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json", ...turnstileHeaders() },
          body: JSON.stringify({ email, locale }),
        });
        const payload = (await response.json().catch(() => ({}))) as { error?: string; message?: string };
        if (!response.ok) throw new Error(payload.error || copy.retry);
        setNotice(payload.message || copy.resetSent);
        return;
      } else if (tab === "reset") {
        const response = await fetch("/api/auth/reset-password", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json", ...turnstileHeaders() },
          body: JSON.stringify({ token: resetToken, password }),
        });
        const payload = (await response.json().catch(() => ({}))) as { error?: string };
        if (!response.ok) throw new Error(payload.error || copy.invalidLink);
        await auth.refresh();
        navigate(next);
        return;
      }
      else await auth.login({ email, password });
      navigate(next);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : copy.retry);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <PhotoBanner image="/images/dubai-marina-twilight.jpg" title={copy.bannerTitle} lede={copy.bannerLede} />
      <main className="mx-auto grid max-w-5xl items-center gap-12 px-6 py-16 lg:grid-cols-2">
        <div>
          <p className="text-[11px] font-semibold tracking-widest text-gold-700 uppercase">{copy.eyebrow}</p>
          <h1 className="font-display mt-3 text-5xl font-medium">{copy.title}</h1>
          <p className="mt-4 max-w-md text-navy-900/70">{copy.lede}</p>
        </div>
        <form onSubmit={(event) => void submit(event)} className="rounded-2xl bg-white p-8 shadow-xl ring-1 ring-black/5">
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-sand-100 p-1" role="tablist">
            <button type="button" role="tab" aria-selected={tab === "login"} className={`rounded-lg py-2 text-sm font-semibold ${tab === "login" ? "bg-white shadow" : ""}`} onClick={() => setTab("login")}>{copy.signIn}</button>
            <button type="button" role="tab" aria-selected={tab === "signup"} className={`rounded-lg py-2 text-sm font-semibold ${tab === "signup" ? "bg-white shadow" : ""}`} onClick={() => setTab("signup")}>{copy.create}</button>
          </div>
          <div className="mt-6 space-y-4">
            {tab === "signup" && (
              <label className="block text-sm"><span className="text-[10px] font-bold tracking-wider uppercase">{copy.name}</span><input className={`${input} mt-1`} value={name} onChange={(event) => setName(event.target.value)} required /></label>
            )}
            {tab !== "reset" && (
              <label className="block text-sm"><span className="text-[10px] font-bold tracking-wider uppercase">{copy.email}</span><input type="email" className={`${input} mt-1`} value={email} onChange={(event) => setEmail(event.target.value)} required /></label>
            )}
            {tab !== "forgot" && (
              <label className="block text-sm"><span className="text-[10px] font-bold tracking-wider uppercase">{tab === "reset" ? copy.newPassword : copy.password}</span><input type="password" minLength={tab === "signup" || tab === "reset" ? 8 : 1} className={`${input} mt-1`} value={password} onChange={(event) => setPassword(event.target.value)} required /></label>
            )}
          </div>
          {tab === "login" && <button type="button" className="mt-3 text-xs font-semibold text-gold-700" onClick={() => setTab("forgot")}>{copy.forgot}</button>}
          {tab === "signup" && (
            <label className="mt-4 flex cursor-pointer items-start gap-2 text-xs text-navy-900/75">
              <input type="checkbox" checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)} className="mt-0.5 accent-navy-900" required />
              <span>{copy.agree} <Link to="/terms" className="font-semibold text-gold-700 underline">{copy.terms}</Link> ({TERMS_VERSION}).</span>
            </label>
          )}
          {verified && <p className="mt-4 text-sm text-navy-900/80">{copy.verified}</p>}
          {verifyFailed && <p className="mt-4 text-sm text-red-800">{copy.verifyInvalid}</p>}
          {error && <p className="mt-4 text-sm text-red-800">{error}</p>}
          {notice && <p className="mt-4 text-sm text-navy-900/80">{notice}</p>}
          <TurnstileField />
          {verifyToken && <button type="button" disabled={busy} className="mt-4 w-full rounded-xl bg-gold-600 py-3 text-sm font-semibold text-navy-950" onClick={() => void verifyFromLink()}>{copy.verifyEmail}</button>}
          {auth.user && !auth.user.emailVerified && (
            <button type="button" className="mt-3 w-full rounded-xl bg-white py-3 text-sm font-semibold ring-1 ring-black/10" onClick={() => void fetch("/api/auth/resend-verification", { method: "POST", credentials: "include", headers: { "content-type": "application/json" }, body: JSON.stringify({ locale }) }).then(async (response) => {
              const payload = (await response.json().catch(() => ({}))) as { message?: string };
              setNotice(payload.message || (response.ok ? copy.checkEmail : copy.emailFailed));
            })}>{copy.resend}</button>
          )}
          <button type="submit" disabled={busy} className="mt-6 w-full rounded-xl bg-navy-900 py-3 text-sm font-semibold text-sand-50 disabled:opacity-60">{busy ? copy.wait : tab === "signup" ? copy.create : tab === "forgot" ? copy.sendReset : tab === "reset" ? copy.savePassword : copy.login}</button>
          <p className="mt-4 text-center text-xs text-navy-900/50">{copy.help} <Link to="/support" className="font-semibold text-gold-700">{copy.contact}</Link></p>
        </form>
      </main>
      <SiteFooter />
    </div>
  );
}
