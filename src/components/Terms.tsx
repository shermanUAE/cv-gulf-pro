import { PhotoBanner, SiteFooter, SiteHeader } from "./SiteHeader";
import { DEFAULT_PLAN_CONFIG, SUPPORT_EMAIL, TERMS_VERSION } from "../lib/plan-config";

export function Terms() {
  const c = DEFAULT_PLAN_CONFIG;
  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <PhotoBanner
        image="/images/dubai-difc-parallax.jpg"
        title="Terms &amp; Fair-Use Policy"
        lede={`Version ${TERMS_VERSION} · Plain-English summary followed by our full service limitations and fair-use terms.`}
      />

      <main className="mx-auto max-w-4xl space-y-8 px-6 py-10">
        {/* Plain-English Summary Box */}
        <section className="rounded-2xl border border-gold-600/40 bg-white p-6 shadow-xs">
          <h2 className="font-display text-2xl font-medium">Fair Use Summary</h2>
          <p className="mt-2 text-sm text-navy-900/75">
            Fair-use caps keep our once-off {c.memberPriceAed} AED membership sustainable by covering real AI processing costs while preventing automated abuse.
          </p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-sand-50 p-4 text-xs">
              <p className="font-semibold text-navy-900">Member Tier ({c.memberPriceAed} AED once-off)</p>
              <p className="mt-1 text-navy-900/75">Up to {c.cvLifetimeCap} CVs, {c.coverLetterLifetimeCap} cover letters, {c.paidGuideDownloads} UAE Guide downloads, and {c.includedMockInterviews} included mock interview.</p>
            </div>
            <div className="rounded-xl bg-sand-50 p-4 text-xs">
              <p className="font-semibold text-navy-900">Daily AI Limits (UAE Midnight Reset)</p>
              <p className="mt-1 text-navy-900/75">{c.dailyAiCvCoverLimit} CV/cover letter AI generations and {c.dailyAiInsightsLimit} industry insights requests per day. Credit packs do not bypass daily limits.</p>
            </div>
            <div className="rounded-xl bg-sand-50 p-4 text-xs">
              <p className="font-semibold text-navy-900">Add-ons &amp; Visitors</p>
              <p className="mt-1 text-navy-900/75">Extra mock interviews are USD {c.extraMockInterviewUsd.toFixed(2)} each; credit packs ({c.creditPack25Credits} generations for USD {c.creditPack25PriceUsd.toFixed(2)}) extend caps. Visitors get {c.visitorFreeCoverLetters} free cover letter and {c.visitorFreeGuideDownloads} free UAE Guide download (account signup required to download).</p>
            </div>
            <div className="rounded-xl bg-sand-50 p-4 text-xs">
              <p className="font-semibold text-navy-900">Lifetime &amp; Support</p>
              <p className="mt-1 text-navy-900/75">“Lifetime” means the operational life of the CV Gulf Pro service. Questions? Email {SUPPORT_EMAIL}.</p>
            </div>
          </div>
        </section>

        {/* Full Terms & Small Print */}
        <section className="space-y-6 rounded-2xl border border-navy-900/10 bg-white p-8 text-sm leading-relaxed text-navy-900/80">
          <div>
            <h3 className="font-display text-lg font-medium text-navy-900">1. Fair Use &amp; Processing Caps</h3>
            <p className="mt-1">
              Each Member account includes up to {c.cvLifetimeCap} CVs created/downloaded, {c.coverLetterLifetimeCap} cover letters generated, {c.paidGuideDownloads} UAE Relocation Guide PDF downloads, {c.dailyAiCvCoverLimit} CV/cover letter AI generations per day and {c.dailyAiInsightsLimit} industry insights requests per day (resetting at 00:00 UAE time, UTC+4), and {c.includedMockInterviews} included mock interview with stored recording and scorecard. Additional mock interviews cost USD {c.extraMockInterviewUsd.toFixed(2)} each, paid before the session starts. Members who reach a CV or cover letter cap may purchase optional credit packs ({c.creditPack25Credits} generations for USD {c.creditPack25PriceUsd.toFixed(2)}). Add-on payments are charged in USD through PayNow. Failed generations never consume quota. We reserve the right to adjust fair-use caps with reasonable prior notice.
            </p>
          </div>

          <div>
            <h3 className="font-display text-lg font-medium text-navy-900">2. Anonymous Visitors &amp; Free Downloads</h3>
            <p className="mt-1">
              Anonymous visitors may generate {c.visitorFreeCoverLetters} free cover letter preview and claim {c.visitorFreeGuideDownloads} free UAE Relocation Guide download. Account creation and email verification are required before downloading. To prevent automated abuse, free visitor limits are enforced using a signed visitor cookie, hashed IP address, and device signal.
            </p>
          </div>

          <div>
            <h3 className="font-display text-lg font-medium text-navy-900">3. Definition of “Lifetime Access”</h3>
            <p className="mt-1">
              “Lifetime Access” refers to the operational lifetime of the CV Gulf Pro service, not the lifetime of the user. We reserve the right to add, update, or retire features with reasonable notice to members.
            </p>
          </div>

          <div>
            <h3 className="font-display text-lg font-medium text-navy-900">4. Anti-Abuse &amp; Account Integrity</h3>
            <p className="mt-1">
              Accounts are strictly for individual personal use. We reserve the right to throttle, suspend, or terminate accounts without refund where automated bots, scrapers, credential sharing, commercial resale, or circumvention of fair-use limits is detected.
            </p>
          </div>

          <div>
            <h3 className="font-display text-lg font-medium text-navy-900">5. Mock Interview Recordings &amp; Retention</h3>
            <p className="mt-1">
              Explicit recording consent is captured before any mock interview recording is saved. Recordings are stored privately and played back via time-limited signed URLs. Default retention is 90 days, after which recordings are automatically deleted. Users may delete their recordings earlier at any time from their account or by emailing {SUPPORT_EMAIL}.
            </p>
          </div>

          <div>
            <h3 className="font-display text-lg font-medium text-navy-900">6. Platinum VIP Waiting List</h3>
            <p className="mt-1">
              Registering on the Platinum VIP waiting list is an expression of interest only. It creates no binding obligation, does not guarantee a cohort place or final price, and requires no payment at registration.
            </p>
          </div>

          <div className="rounded-xl border border-amber-500/40 bg-amber-50 p-4 text-xs text-amber-950">
            <h3 className="font-semibold">7. Governing Law &amp; Dispute Resolution (Pending UAE Legal Review)</h3>
            <p className="mt-1">
              Placeholder notice: Governing law, UAE jurisdiction, and consumer dispute resolution wording are flagged for review and finalisation by a UAE-qualified lawyer prior to commercial launch. This draft clause is not final legal advice.
            </p>
          </div>
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
