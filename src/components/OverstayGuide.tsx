import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, CheckCircle2, ExternalLink, ShieldAlert } from "lucide-react";
import { PhotoBanner, SiteFooter, SiteHeader } from "./SiteHeader";
import { ComingSoon } from "./ComingSoon";
import { useFeatureFlags } from "../lib/feature-flags";

interface GuideFact {
  id: string;
  topic: string;
  figure: string;
  sourceUrl: string;
  authority: string;
  verifiedAt: string;
  verifiedBy: string;
}

interface AskResponse {
  answer: string;
  citations: { topic: string; authority: string; sourceUrl: string; verifiedAt: string }[];
  disclaimer: string;
}

const DISCLAIMER = "General information, not legal advice. Rules change. Always confirm with the official authority.";

const OFFICIAL_CONTACTS = [
  { name: "Federal Authority for Identity, Citizenship, Customs & Port Security (ICP)", scope: "Abu Dhabi, Sharjah, Ajman, UAQ, RAK, Fujairah", url: "https://icp.gov.ae/en/" },
  { name: "GDRFA Dubai", scope: "Dubai-issued visit, tourist, and residence visas", url: "https://www.gdrfad.gov.ae/en" },
  { name: "Ministry of Human Resources & Emiratisation (MOHRE)", scope: "Mainland work permits, labour complaints & absence reports", url: "https://www.mohre.gov.ae/en/" },
  { name: "UAE Government Portal (u.ae)", scope: "Official federal visa, residency, and travel guidance", url: "https://u.ae/en/information-and-services/visa-and-emirates-id" },
];

const CHECKLISTS = [
  {
    title: "Overstayed a Visit or Tourist Visa (Inside UAE)",
    steps: [
      "Check your exact fine balance on ICP Smart Services (federal) or GDRFA Dubai (Dubai visa).",
      "Confirm whether you can extend, change status inside the country, or need an outpass (leave permit).",
      "Pay accrued fines online or at an authorised typing/Amer centre and keep the official receipt.",
      "Exit or complete status change before any new daily accrual starts.",
    ],
  },
  {
    title: "Residence Visa Cancelled or Expired",
    steps: [
      "Read the final grace-period date printed on your official cancellation document.",
      "Confirm your sponsor has cancelled both your MOHRE work permit (if mainland) and residency visa.",
      "If switching employers, ensure the new entry permit / status change completes before grace expiry.",
      "If leaving the UAE, settle any overstay fines and check for travel bans before booking your flight.",
    ],
  },
  {
    title: "Already Outside the UAE with Possible Overstay or Ban",
    steps: [
      "Check your visa status and fine balance online via ICP or GDRFA Dubai using your passport/UID.",
      "Check for legal cases or travel bans via Dubai Police (Dubai cases) or UAE Public Prosecution.",
      "Do not book travel back to the UAE until any fine, absconding report, or entry ban is formally cleared.",
    ],
  },
];

export function OverstayGuide() {
  const flags = useFeatureFlags();
  const [facts, setFacts] = useState<GuideFact[]>([]);
  const [hasStale60, setHasStale60] = useState(false);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [qaResult, setQaResult] = useState<AskResponse | null>(null);

  useEffect(() => {
    if (!flags.overstayGuide) return;
    fetch("/api/guide-facts")
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!data) return;
        setFacts(Array.isArray(data.facts) ? data.facts : []);
        setHasStale60(Boolean(data.stale?.hasStale60));
      })
      .catch(() => undefined);
  }, [flags.overstayGuide]);

  if (!flags.overstayGuide) {
    return <ComingSoon title="UAE Overstay Fines" titleAr="غرامات تجاوز الإقامة في الإمارات" />;
  }

  async function handleAsk(e: FormEvent) {
    e.preventDefault();
    if (!question.trim()) return;
    setAsking(true);
    try {
      const res = await fetch("/api/guide-facts/ask", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: question.trim() }),
      });
      if (res.ok) setQaResult((await res.json()) as AskResponse);
    } finally {
      setAsking(false);
    }
  }

  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <PhotoBanner
        image="/images/abu-dhabi-corniche.jpg"
        title="UAE Overstay &amp; Fines Guide"
        lede="Official-source reference for visa expiry, grace periods, employer responsibilities, free zones, outpasses, and travel ban checks."
      />

      <main className="mx-auto max-w-6xl space-y-10 px-6 py-10">
        {/* Mandatory Disclaimer */}
        <div className="flex items-start gap-3 rounded-xl border border-gold-600/40 bg-gold-600/10 p-4 text-sm text-navy-900">
          <ShieldAlert className="mt-0.5 size-5 shrink-0 text-gold-700" />
          <p className="font-medium">{DISCLAIMER}</p>
        </div>

        {/* >60-day stale warning banner */}
        {hasStale60 && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-500/50 bg-amber-50 p-4 text-sm text-amber-950">
            <AlertTriangle className="mt-0.5 size-5 shrink-0 text-amber-600" />
            <p>One or more official figures below were last verified over 60 days ago. Please confirm directly on ICP or GDRFA before acting.</p>
          </div>
        )}

        {/* Verified Official Figures Table */}
        <section className="space-y-4">
          <h2 className="font-display text-2xl font-medium">Verified Official Figures &amp; Portals</h2>
          <div className="grid gap-4 md:grid-cols-2">
            {facts.map((fact) => (
              <article key={fact.id} className="flex flex-col justify-between rounded-2xl border border-navy-900/10 bg-white p-5 shadow-xs">
                <div className="space-y-2">
                  <h3 className="text-sm font-semibold text-navy-900">{fact.topic}</h3>
                  <p className="text-sm leading-relaxed text-navy-900/80">{fact.figure}</p>
                </div>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-navy-900/10 pt-3 text-xs text-navy-900/60">
                  <span>Last verified: {new Date(fact.verifiedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}</span>
                  <a href={fact.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-gold-700 hover:underline">
                    {fact.authority}
                    <ExternalLink className="size-3" />
                  </a>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Core Guide Sections (Equal-Height Cards) */}
        <section className="grid gap-6 md:grid-cols-2">
          <article className="flex flex-col rounded-2xl border border-navy-900/10 bg-white p-6">
            <h2 className="font-display text-xl font-medium">1. What Counts as an Overstay</h2>
            <p className="mt-2 text-sm leading-relaxed text-navy-900/75">
              Remaining in the UAE past the expiry date of a visit or tourist visa, or past the end of your official grace period after a residence or employment visa expires or is cancelled, triggers daily overstay fines. Always check the exact final date on your visa or cancellation paper.
            </p>
          </article>

          <article className="flex flex-col rounded-2xl border border-navy-900/10 bg-white p-6">
            <h2 className="font-display text-xl font-medium">2. Individuals (Inside &amp; Outside UAE)</h2>
            <p className="mt-2 text-sm leading-relaxed text-navy-900/75">
              Fines accrue daily until you either change status legally or depart the country. Inside the UAE, verify your balance on ICP or GDRFA Dubai and pay online or via an authorised Amer/typing centre. If you are already outside the UAE, confirm clearance online before applying for a new visa.
            </p>
          </article>

          <article className="flex flex-col rounded-2xl border border-navy-900/10 bg-white p-6">
            <h2 className="font-display text-xl font-medium">3. Companies &amp; Employers</h2>
            <p className="mt-2 text-sm leading-relaxed text-navy-900/75">
              Sponsors are responsible for timely work permit and residence visa cancellation for sponsored staff. Mainland employers file Absence From Work (absconding) reports via MOHRE. Resolving an absconding report or company-side fine requires formal clearance through MOHRE and the issuing immigration authority.
            </p>
          </article>

          <article className="flex flex-col rounded-2xl border border-navy-900/10 bg-white p-6">
            <h2 className="font-display text-xl font-medium">4. Free Zones vs Mainland</h2>
            <p className="mt-2 text-sm leading-relaxed text-navy-900/75">
              Free zone residence visas are sponsored by the relevant free zone authority (e.g., DMCC, DIFC, ADGM, DAFZA, RAKEZ) rather than MOHRE, while immigration fines and outpasses are processed through GDRFA Dubai (for Dubai free zones) or ICP (for other emirates). Always coordinate cancellations through your free zone portal first.
            </p>
          </article>

          <article className="flex flex-col rounded-2xl border border-navy-900/10 bg-white p-6">
            <h2 className="font-display text-xl font-medium">5. Travel Bans, Entry Bans &amp; Outpass</h2>
            <p className="mt-2 text-sm leading-relaxed text-navy-900/75">
              A travel ban restricts exit due to an open police, financial, or court case; an entry ban restricts re-entry after certain immigration or labour violations. An outpass (leave permit) is issued by ICP or GDRFA Dubai when an overstaying resident or visitor needs formal permission to exit after settling or addressing fines.
            </p>
          </article>

          <article className="flex flex-col rounded-2xl border border-navy-900/10 bg-white p-6">
            <h2 className="font-display text-xl font-medium">6. Amnesty &amp; Regularisation Programmes</h2>
            <p className="mt-2 text-sm leading-relaxed text-navy-900/75">
              UAE visa amnesty and fine-waiver initiatives are strictly time-limited and announced officially by ICP and GDRFA. Never rely on social media claims—verify active dates and eligibility solely on icp.gov.ae, gdrfad.gov.ae, or u.ae.
            </p>
          </article>
        </section>

        {/* Step-by-step Action Checklists */}
        <section className="space-y-4">
          <h2 className="font-display text-2xl font-medium">Step-by-Step Action Checklists</h2>
          <div className="grid gap-6 lg:grid-cols-3">
            {CHECKLISTS.map((list) => (
              <div key={list.title} className="flex flex-col rounded-2xl border border-navy-900/10 bg-white p-6">
                <h3 className="text-base font-semibold text-navy-900">{list.title}</h3>
                <ul className="mt-4 space-y-2.5 text-sm text-navy-900/75">
                  {list.steps.map((step) => (
                    <li key={step} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-gold-700" />
                      <span>{step}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>

        {/* Fact-Grounded Q&A Widget */}
        <section className="rounded-2xl border border-navy-900/10 bg-white p-6">
          <h2 className="font-display text-xl font-medium">Ask the Verified Guide</h2>
          <p className="mt-1 text-sm text-navy-900/65">Answers strictly from our verified official facts table with direct authority citations.</p>
          <form onSubmit={handleAsk} className="mt-4 flex flex-col gap-3 sm:flex-row">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="e.g., How do I check Dubai overstay fines or travel bans?"
              aria-label="Ask a question about UAE overstay rules"
              className="flex-1 rounded-xl border border-navy-900/15 bg-sand-50 px-4 py-2.5 text-sm text-navy-900 focus:border-gold-600 focus:outline-none"
            />
            <button
              type="submit"
              disabled={asking}
              className="rounded-xl bg-navy-900 px-5 py-2.5 text-sm font-semibold text-sand-50 transition hover:bg-navy-900/90 disabled:opacity-50"
            >
              {asking ? "Checking..." : "Check verified facts"}
            </button>
          </form>
          {qaResult && (
            <div className="mt-4 space-y-3 rounded-xl bg-sand-50 p-4 text-sm">
              <p className="whitespace-pre-line text-navy-900">{qaResult.answer}</p>
              {qaResult.citations.length > 0 && (
                <div className="flex flex-wrap gap-3 border-t border-navy-900/10 pt-2 text-xs">
                  {qaResult.citations.map((c) => (
                    <a key={c.topic} href={c.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-gold-700 hover:underline">
                      {c.authority}
                      <ExternalLink className="size-3" />
                    </a>
                  ))}
                </div>
              )}
              <p className="text-xs text-navy-900/55">{qaResult.disclaimer}</p>
            </div>
          )}
        </section>

        {/* Official Authorities Directory */}
        <section className="space-y-4">
          <h2 className="font-display text-2xl font-medium">Official UAE Authorities</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            {OFFICIAL_CONTACTS.map((c) => (
              <a
                key={c.url}
                href={c.url}
                target="_blank"
                rel="noreferrer"
                className="flex items-center justify-between gap-4 rounded-2xl border border-navy-900/10 bg-white p-5 no-underline transition hover:border-gold-600"
              >
                <div>
                  <p className="text-sm font-semibold text-navy-900">{c.name}</p>
                  <p className="mt-1 text-xs text-navy-900/65">{c.scope}</p>
                </div>
                <ExternalLink className="size-4 shrink-0 text-gold-700" />
              </a>
            ))}
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
