import { useEffect, useState } from "react";
import { useFeatureFlags } from "../lib/feature-flags";
import { SUPPORT_EMAIL } from "../lib/plan-config";
import { turnstileHeaders } from "../lib/turnstile";
import { Link } from "react-router-dom";
import { useLocale } from "../lib/i18n";
import { legalCopy } from "../lib/ui-copy";

interface UsagePayload {
  counters: { cv: number; cover_letter: number; mock_interview: number; guide_download: number };
  credits: number;
  dailyAiCvCoverUsed: number;
  dailyAiInsightsUsed: number;
  limits: {
    cvCap: number;
    coverLetterCap: number;
    dailyAiCvCoverLimit: number;
    dailyAiInsightsLimit: number;
    includedMockInterviews: number;
    guideDownloadLimit: number;
    creditPack25PriceAed: number;
    creditPack25PriceUsd: number;
    creditPack25Credits: number;
  };
}

function MeterBar({ label, used, limit }: { label: string; used: number; limit: number }) {
  const pct = limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
  const nearLimit = pct >= 90;
  return (
    <div className="space-y-1.5 rounded-xl border border-navy-900/10 bg-sand-50 p-3.5">
      <div className="flex items-center justify-between text-xs font-medium text-navy-900">
        <span>{label}</span>
        <span className={nearLimit ? "font-semibold text-amber-700" : "text-navy-900/70"}>
          {used} of {limit}
        </span>
      </div>
      <div className="h-1.5 w-full overflow-hidden rounded-full bg-navy-900/10">
        <div className={`h-full rounded-full transition-all ${nearLimit ? "bg-amber-500" : "bg-gold-600"}`} style={{ width: `${pct}%` }} />
      </div>
      {nearLimit && (
        <p className="text-[11px] text-amber-800">Approaching your fair-use allowance. Extra credit packs are available anytime.</p>
      )}
    </div>
  );
}

export function UsageMeter() {
  const flags = useFeatureFlags();
  const { locale } = useLocale();
  const legal = legalCopy(locale);
  const [data, setData] = useState<UsagePayload | null>(null);
  const [packMsg, setPackMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!flags.usageLimits) return;
    fetch("/api/usage/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((payload) => {
        if (payload) setData(payload as UsagePayload);
      })
      .catch(() => undefined);
  }, [flags.usageLimits]);

  if (!flags.usageLimits || !data) return null;

  async function requestCreditPack() {
    setPackMsg(null);
    const res = await fetch("/api/payments/addon/initiate", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...turnstileHeaders() },
      body: JSON.stringify({ addonType: "credit_pack_25" }),
    });
    const payload = await res.json().catch(() => ({}));
    setPackMsg(payload.message || `Contact ${SUPPORT_EMAIL} to add a credit pack.`);
  }

  return (
    <section className="rounded-2xl border border-navy-900/10 bg-white p-6 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-xl font-medium text-navy-900">Fair-Use Allowance</h2>
          <p className="mt-0.5 text-xs text-navy-900/65">
            CVs used {data.counters.cv} of {data.limits.cvCap} · Extra credits available: {data.credits}
          </p>
        </div>
        <button
          type="button"
          onClick={requestCreditPack}
          className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-sand-50 hover:bg-navy-900/90"
        >
          Add {data.limits.creditPack25Credits} credits (USD {data.limits.creditPack25PriceUsd.toFixed(2)})
        </button>
      </div>
      <p className="mt-2 text-xs text-navy-900/70">{legal.checkoutRefund} <Link to="/refund" className="font-semibold text-gold-700 underline">{locale === "ar" ? "سياسة الاسترداد" : "Refund policy"}</Link></p>

      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <MeterBar label="CVs used" used={data.counters.cv} limit={data.limits.cvCap} />
        <MeterBar label="Cover letters" used={data.counters.cover_letter} limit={data.limits.coverLetterCap} />
        <MeterBar label="Today's CV &amp; cover AI" used={data.dailyAiCvCoverUsed} limit={data.limits.dailyAiCvCoverLimit} />
        <MeterBar label="Today's insights AI" used={data.dailyAiInsightsUsed} limit={data.limits.dailyAiInsightsLimit} />
        <MeterBar label="UAE Guide downloads" used={data.counters.guide_download} limit={data.limits.guideDownloadLimit} />
        <MeterBar label="Mock interviews" used={data.counters.mock_interview} limit={data.limits.includedMockInterviews} />
      </div>

      {packMsg && <p className="mt-3 text-xs font-medium text-navy-900/80">{packMsg}</p>}
    </section>
  );
}
