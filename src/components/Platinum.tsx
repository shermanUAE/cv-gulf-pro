import { useState, type FormEvent } from "react";
import { CheckCircle2, Sparkles } from "lucide-react";
import { PhotoBanner, SiteFooter, SiteHeader } from "./SiteHeader";
import { ComingSoon } from "./ComingSoon";
import { useFeatureFlags } from "../lib/feature-flags";
import { DEFAULT_PLAN_CONFIG } from "../lib/plan-config";

const VALUE_CARDS = [
  { title: "Dedicated Onboarding Consultant", body: "Personal arrival planning and UAE relocation checklist tailored to your timeline (planned for founding cohort)." },
  { title: "Real Estate & Moving Support", body: "Finding, renting, or buying apartments—plus relocation support for current UAE residents—through a planned dedicated partner company." },
  { title: "Legal Cover", body: "Access to planned UAE legal consultation cover for employment contracts, tenancy, and relocation questions." },
  { title: "Typing Centre & Documents", body: "Planned priority typing centre access for certified document translation, attestations, and driver's licence conversion." },
  { title: "Bank Account Assistance", body: "Guided preparation and planned partner introductions to streamline UAE personal bank account opening." },
  { title: "Exclusive Member Discounts", body: "Curated discounts on everyday UAE amenities and settling-in essentials (planned partner network)." },
];

const INTEREST_OPTIONS = [
  { id: "real_estate", label: "Real estate & moving" },
  { id: "legal_cover", label: "Legal cover" },
  { id: "banking", label: "Banking help" },
  { id: "documents", label: "Documents & typing centre" },
  { id: "concierge", label: "Onboarding concierge" },
  { id: "discounts", label: "Member discounts" },
] as const;

export function Platinum() {
  const flags = useFeatureFlags();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [locationStatus, setLocationStatus] = useState<"inside_uae" | "outside_uae">("outside_uae");
  const [interests, setInterests] = useState<string[]>(["concierge"]);
  const [consent, setConsent] = useState(false);
  const [website, setWebsite] = useState(""); // honeypot
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ message: string; roundedPosition?: number } | null>(null);

  if (!flags.platinumWaitlist) {
    return <ComingSoon title="Platinum" titleAr="بلاتينيوم" />;
  }

  function toggleInterest(id: string) {
    setInterests((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (interests.length === 0) {
      setError("Please select at least one area of interest.");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/platinum/waitlist", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          email,
          phone,
          locationStatus,
          interests,
          consent,
          website,
          source: "platinum-page",
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Unable to register right now. Please try again.");
      } else {
        setResult({ message: data.message, roundedPosition: data.roundedPosition });
      }
    } catch {
      setError("Network error. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <PhotoBanner
        image="/images/hero-slider/01-emirates-palace.jpg"
        title="CV Gulf Pro Platinum"
        lede={`Coming Soon — Your landing in the UAE, handled. One payment of ${DEFAULT_PLAN_CONFIG.platinumPriceAed} AED for our limited founding cohort.`}
      />

      <main className="mx-auto max-w-6xl space-y-12 px-6 py-12">
        {/* Founding Cohort Narrative */}
        <section className="rounded-2xl bg-navy-950 p-8 text-sand-50">
          <div className="inline-flex items-center gap-2 rounded-full bg-gold-600/20 px-3 py-1 text-xs font-semibold text-gold-600">
            <Sparkles className="size-3.5" />
            Coming Soon · Waiting List Only (No Payment Today)
          </div>
          <h2 className="mt-4 font-display text-3xl font-medium">
            Your landing in the UAE, handled. One payment of {DEFAULT_PLAN_CONFIG.platinumPriceAed} AED.
          </h2>
          <p className="mt-3 max-w-3xl text-sm leading-relaxed text-sand-50/80">
            A personal onboarding consultant, a planned trusted property partner, legal cover, banking help, and member-only discounts. Launching with a limited founding cohort. Join the waiting list to express interest in a founding place and founding price.
          </p>
        </section>

        {/* Equal-Height Symmetrical Value Cards */}
        <section className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {VALUE_CARDS.map((card) => (
            <article key={card.title} className="flex h-full flex-col rounded-2xl border border-navy-900/10 bg-white p-6 shadow-xs">
              <h3 className="font-display text-lg font-medium text-navy-900">{card.title}</h3>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-navy-900/75">{card.body}</p>
            </article>
          ))}
        </section>

        {/* Waiting List Form */}
        <section className="mx-auto max-w-2xl rounded-2xl border border-navy-900/10 bg-white p-8 shadow-xs">
          <h2 className="font-display text-2xl font-medium">Join the Founding Cohort Waiting List</h2>
          <p className="mt-1 text-sm text-navy-900/65">
            Expression of interest only—no payment is taken and no obligation applies.
          </p>

          {result ? (
            <div className="mt-6 flex items-start gap-3 rounded-xl border border-emerald-600/30 bg-emerald-50 p-4 text-sm text-emerald-950">
              <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-emerald-600" />
              <div>
                <p className="font-semibold">{result.message}</p>
                {result.roundedPosition && (
                  <p className="mt-1 text-xs text-emerald-800">Estimated cohort position: within the first {result.roundedPosition} registrants.</p>
                )}
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-6 space-y-4">
              {/* Hidden honeypot field */}
              <div className="hidden" aria-hidden="true">
                <label htmlFor="platinum-website">Website</label>
                <input id="platinum-website" name="website" tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="plat-name" className="block text-xs font-semibold text-navy-900">Full name</label>
                  <input
                    id="plat-name"
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-navy-900/15 bg-sand-50 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="plat-email" className="block text-xs font-semibold text-navy-900">Email address</label>
                  <input
                    id="plat-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-navy-900/15 bg-sand-50 px-3.5 py-2.5 text-sm"
                  />
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="plat-phone" className="block text-xs font-semibold text-navy-900">Phone (with country code)</label>
                  <input
                    id="plat-phone"
                    type="tel"
                    required
                    placeholder="+971 50 000 0000"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-navy-900/15 bg-sand-50 px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="plat-location" className="block text-xs font-semibold text-navy-900">Current location</label>
                  <select
                    id="plat-location"
                    value={locationStatus}
                    onChange={(e) => setLocationStatus(e.target.value as "inside_uae" | "outside_uae")}
                    className="mt-1 w-full rounded-xl border border-navy-900/15 bg-sand-50 px-3.5 py-2.5 text-sm"
                  >
                    <option value="outside_uae">Outside the UAE (planning move)</option>
                    <option value="inside_uae">Already inside the UAE</option>
                  </select>
                </div>
              </div>

              <fieldset>
                <legend className="text-xs font-semibold text-navy-900">What interests you most?</legend>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  {INTEREST_OPTIONS.map((opt) => (
                    <label key={opt.id} className="flex cursor-pointer items-center gap-2 rounded-xl border border-navy-900/10 bg-sand-50 px-3 py-2 text-xs font-medium">
                      <input
                        type="checkbox"
                        checked={interests.includes(opt.id)}
                        onChange={() => toggleInterest(opt.id)}
                        className="accent-navy-900"
                      />
                      <span>{opt.label}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

              <label className="flex cursor-pointer items-start gap-2 text-xs text-navy-900/75">
                <input
                  type="checkbox"
                  required
                  checked={consent}
                  onChange={(e) => setConsent(e.target.checked)}
                  className="mt-0.5 accent-navy-900"
                />
                <span>I consent to CV Gulf Pro contacting me by email or phone when Platinum launches. Joining the waiting list carries no obligation or payment.</span>
              </label>

              {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-xs font-medium text-red-700">{error}</p>}

              <button
                type="submit"
                disabled={submitting}
                className="w-full rounded-xl bg-navy-900 px-6 py-3 text-sm font-semibold text-sand-50 transition hover:bg-navy-900/90 disabled:opacity-50"
              >
                {submitting ? "Submitting..." : "Join Platinum Waiting List"}
              </button>
            </form>
          )}
        </section>
      </main>
      <SiteFooter />
    </div>
  );
}
