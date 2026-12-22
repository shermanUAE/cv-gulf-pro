import { useEffect, useState, type FormEvent } from "react";
import { AlertTriangle, Download, PauseCircle, PlayCircle, ShieldCheck } from "lucide-react";
import { PhotoBanner, SiteFooter, SiteHeader } from "./SiteHeader";

interface Overview {
  admin: string;
  cost: {
    today: string;
    breaker: { paused: boolean; reason?: string; trippedAt?: string };
    globalTodayUnits: number;
    globalDailyBudgetUnits: number;
    totalSpendAed: number;
    paidMembersTracked: number;
    avgAiCostPerPaidMemberAed: number;
    avgAiCostAlertAed: number;
    avgAiCostAlertTriggered: boolean;
    aiReservePct: number;
    creditPackSalesAed: number;
    aiReserveAed: number;
    spendByDay: { day: string; units: number; aed: number; calls: number }[];
    spendByUser: { userId: string; units: number; aed: number; calls: number }[];
  };
  waitlistSummary: { total: number; confirmed: number; interestCounts: Record<string, number> };
}

interface GuideFact {
  id: string;
  topic: string;
  figure: string;
  sourceUrl: string;
  authority: string;
  verifiedAt: string;
}

interface WaitlistRow {
  id: string;
  name: string;
  email: string;
  phone: string;
  locationStatus: string;
  interests: string[];
  confirmed: boolean;
  createdAt: string;
}

interface TrackedUser {
  userId: string;
  email: string;
  counters: { cv: number; cover_letter: number; mock_interview: number; guide_download: number };
  credits: number;
  suspended: boolean;
}

export function AdminDashboard() {
  const [overview, setOverview] = useState<Overview | null>(null);
  const [facts, setFacts] = useState<GuideFact[]>([]);
  const [waitlist, setWaitlist] = useState<WaitlistRow[]>([]);
  const [users, setUsers] = useState<TrackedUser[]>([]);
  const [userQuery, setUserQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [factDraft, setFactDraft] = useState({ id: "", topic: "", figure: "", sourceUrl: "", authority: "" });

  async function loadAll() {
    setError(null);
    const res = await fetch("/api/admin/overview", { credentials: "same-origin" });
    if (!res.ok) {
      setError(res.status === 401 ? "Please log in with an admin account." : "Admin access required (configure ADMIN_EMAILS in Vercel).");
      return;
    }
    const ov = (await res.json()) as Overview;
    setOverview(ov);

    const [fRes, wRes, uRes] = await Promise.all([
      fetch("/api/admin/guide-facts", { credentials: "same-origin" }),
      fetch("/api/admin/waitlist", { credentials: "same-origin" }),
      fetch(`/api/admin/users?q=${encodeURIComponent(userQuery)}`, { credentials: "same-origin" }),
    ]);
    if (fRes.ok) setFacts(((await fRes.json()) as { facts: GuideFact[] }).facts || []);
    if (wRes.ok) setWaitlist(((await wRes.json()) as { entries: WaitlistRow[] }).entries || []);
    if (uRes.ok) setUsers(((await uRes.json()) as { users: TrackedUser[] }).users || []);
  }

  useEffect(() => {
    void loadAll();
  }, []);

  async function toggleBreaker(paused: boolean) {
    await fetch("/api/admin/breaker", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ paused }),
    });
    await loadAll();
  }

  async function saveFact(e: FormEvent) {
    e.preventDefault();
    if (!factDraft.id || !factDraft.topic || !factDraft.figure || !factDraft.sourceUrl) return;
    await fetch("/api/admin/guide-facts", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(factDraft),
    });
    setFactDraft({ id: "", topic: "", figure: "", sourceUrl: "", authority: "" });
    await loadAll();
  }

  async function runUserAction(userId: string, action: "suspend" | "unsuspend" | "grant_credits") {
    await fetch("/api/admin/users/action", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId, action, credits: action === "grant_credits" ? 25 : undefined }),
    });
    await loadAll();
  }

  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <PhotoBanner image="/images/dubai-difc-parallax.jpg" title="Owner &amp; Admin Console" lede="AI spend controls, circuit breaker, Platinum waiting list, verified guide facts, and user quotas." />

      <main className="mx-auto max-w-6xl space-y-8 px-6 py-10">
        {error && (
          <div className="rounded-xl border border-red-300 bg-red-50 p-4 text-sm font-medium text-red-800">{error}</div>
        )}

        {overview && (
          <>
            {/* Cost & Breaker Overview */}
            <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="rounded-2xl border border-navy-900/10 bg-white p-5">
                <p className="text-xs font-semibold text-navy-900/60">Today's Global AI Units</p>
                <p className="mt-1 font-display text-2xl font-medium">
                  {overview.cost.globalTodayUnits} / {overview.cost.globalDailyBudgetUnits}
                </p>
              </div>
              <div className={`rounded-2xl border p-5 ${overview.cost.avgAiCostAlertTriggered ? "border-red-400 bg-red-50" : "border-navy-900/10 bg-white"}`}>
                <p className="text-xs font-semibold text-navy-900/60">Avg AI Cost / Paid Member</p>
                <p className="mt-1 font-display text-2xl font-medium">{overview.cost.avgAiCostPerPaidMemberAed} AED</p>
                {overview.cost.avgAiCostAlertTriggered && (
                  <p className="mt-1 flex items-center gap-1 text-xs font-semibold text-red-700">
                    <AlertTriangle className="size-3.5" /> Exceeds {overview.cost.avgAiCostAlertAed} AED threshold
                  </p>
                )}
              </div>
              <div className="rounded-2xl border border-navy-900/10 bg-white p-5">
                <p className="text-xs font-semibold text-navy-900/60">AI Reserve ({overview.cost.aiReservePct}% of Credit Sales)</p>
                <p className="mt-1 font-display text-2xl font-medium">{overview.cost.aiReserveAed} AED</p>
                <p className="mt-0.5 text-xs text-navy-900/55">Sales: {overview.cost.creditPackSalesAed} AED</p>
              </div>
              <div className="flex flex-col justify-between rounded-2xl border border-navy-900/10 bg-white p-5">
                <div>
                  <p className="text-xs font-semibold text-navy-900/60">Global AI Circuit Breaker</p>
                  <p className="mt-1 text-sm font-semibold">{overview.cost.breaker.paused ? "PAUSED" : "ACTIVE"}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void toggleBreaker(!overview.cost.breaker.paused)}
                  className={`mt-3 inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold ${
                    overview.cost.breaker.paused ? "bg-emerald-600 text-white" : "bg-red-600 text-white"
                  }`}
                >
                  {overview.cost.breaker.paused ? <PlayCircle className="size-4" /> : <PauseCircle className="size-4" />}
                  {overview.cost.breaker.paused ? "Resume AI" : "Pause AI Globally"}
                </button>
              </div>
            </section>

            {/* Platinum Waitlist + CSV Export */}
            <section className="rounded-2xl border border-navy-900/10 bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-medium">Platinum Waiting List ({overview.waitlistSummary.total})</h2>
                  <p className="text-xs text-navy-900/60">Confirmed: {overview.waitlistSummary.confirmed}</p>
                </div>
                <a href="/api/admin/waitlist.csv" className="inline-flex items-center gap-1.5 rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-sand-50 no-underline">
                  <Download className="size-3.5" /> Export CSV
                </a>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-navy-900/10 text-navy-900/60">
                    <tr>
                      <th className="py-2 pr-3">Name</th>
                      <th className="py-2 pr-3">Email</th>
                      <th className="py-2 pr-3">Location</th>
                      <th className="py-2 pr-3">Interests</th>
                      <th className="py-2">Confirmed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {waitlist.map((w) => (
                      <tr key={w.id} className="border-b border-navy-900/5">
                        <td className="py-2 pr-3 font-medium">{w.name}</td>
                        <td className="py-2 pr-3">{w.email}</td>
                        <td className="py-2 pr-3">{w.locationStatus}</td>
                        <td className="py-2 pr-3">{w.interests.join(", ")}</td>
                        <td className="py-2">{w.confirmed ? "Yes" : "Pending"}</td>
                      </tr>
                    ))}
                    {waitlist.length === 0 && (
                      <tr><td colSpan={5} className="py-4 text-center text-navy-900/50">No waiting list entries yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* Guide Facts Editor */}
            <section className="rounded-2xl border border-navy-900/10 bg-white p-6 space-y-4">
              <div className="flex items-center gap-2">
                <ShieldCheck className="size-5 text-gold-700" />
                <h2 className="font-display text-xl font-medium">Official Guide Facts Editor</h2>
              </div>
              <form onSubmit={saveFact} className="grid gap-3 md:grid-cols-2">
                <input placeholder="Fact ID (e.g. fact-daily-fine)" value={factDraft.id} onChange={(e) => setFactDraft({ ...factDraft, id: e.target.value })} className="rounded-xl border border-navy-900/15 bg-sand-50 px-3 py-2 text-xs" />
                <input placeholder="Authority (e.g. ICP / GDRFA Dubai)" value={factDraft.authority} onChange={(e) => setFactDraft({ ...factDraft, authority: e.target.value })} className="rounded-xl border border-navy-900/15 bg-sand-50 px-3 py-2 text-xs" />
                <input placeholder="Topic" value={factDraft.topic} onChange={(e) => setFactDraft({ ...factDraft, topic: e.target.value })} className="rounded-xl border border-navy-900/15 bg-sand-50 px-3 py-2 text-xs" />
                <input placeholder="Official Source URL (https://...)" value={factDraft.sourceUrl} onChange={(e) => setFactDraft({ ...factDraft, sourceUrl: e.target.value })} className="rounded-xl border border-navy-900/15 bg-sand-50 px-3 py-2 text-xs" />
                <input placeholder="Verified figure / rule" value={factDraft.figure} onChange={(e) => setFactDraft({ ...factDraft, figure: e.target.value })} className="rounded-xl border border-navy-900/15 bg-sand-50 px-3 py-2 text-xs md:col-span-2" />
                <button type="submit" className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-sand-50 md:w-fit">Save &amp; Mark Verified Today</button>
              </form>
              <div className="space-y-2 text-xs">
                {facts.map((f) => (
                  <div key={f.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sand-50 p-3">
                    <div>
                      <span className="font-semibold">{f.id}</span> · {f.topic}
                      <p className="text-navy-900/65">{f.figure}</p>
                    </div>
                    <span className="text-navy-900/55">Verified {f.verifiedAt.slice(0, 10)}</span>
                  </div>
                ))}
              </div>
            </section>

            {/* User Lookup */}
            <section className="rounded-2xl border border-navy-900/10 bg-white p-6 space-y-4">
              <h2 className="font-display text-xl font-medium">User Lookup &amp; Quota Controls</h2>
              <div className="flex gap-2">
                <input
                  value={userQuery}
                  onChange={(e) => setUserQuery(e.target.value)}
                  placeholder="Search by email or user ID"
                  className="flex-1 rounded-xl border border-navy-900/15 bg-sand-50 px-3.5 py-2 text-xs"
                />
                <button type="button" onClick={() => void loadAll()} className="rounded-xl bg-navy-900 px-4 py-2 text-xs font-semibold text-sand-50">Search</button>
              </div>
              <div className="space-y-2 text-xs">
                {users.map((u) => (
                  <div key={u.userId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-sand-50 p-3">
                    <div>
                      <p className="font-semibold">{u.email || u.userId} {u.suspended ? "(SUSPENDED)" : ""}</p>
                      <p className="text-navy-900/65">CVs: {u.counters.cv} · Letters: {u.counters.cover_letter} · Guides: {u.counters.guide_download} · Credits: {u.credits}</p>
                    </div>
                    <div className="flex gap-2">
                      <button type="button" onClick={() => void runUserAction(u.userId, "grant_credits")} className="rounded-lg bg-gold-600 px-2.5 py-1 font-semibold text-navy-950">+25 Credits</button>
                      <button type="button" onClick={() => void runUserAction(u.userId, u.suspended ? "unsuspend" : "suspend")} className="rounded-lg bg-navy-900 px-2.5 py-1 font-semibold text-sand-50">
                        {u.suspended ? "Unsuspend" : "Suspend"}
                      </button>
                    </div>
                  </div>
                ))}
                {users.length === 0 && <p className="text-navy-900/50">No tracked users match the query.</p>}
              </div>
            </section>
          </>
        )}
      </main>
      <SiteFooter />
    </div>
  );
}
