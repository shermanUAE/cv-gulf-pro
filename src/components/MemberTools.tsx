import { useEffect, useState } from "react";
import { postAi } from "../lib/ai-client";
import { publicError } from "../lib/public-error";
import type { CV } from "../lib/builder-model";
import { useLocale } from "../lib/i18n";
import { memberToolsCopy } from "../lib/ui-copy";
import { usePlatformStatus } from "../lib/platform-status";

type Job = { title: string; url: string; applyUrl?: string; source: string; sources?: string[]; snippet: string; score: number | null; why: string };
type JobResponse = { mode: "setup" | "live"; jobs: Job[]; page?: number; hasMore?: boolean; total?: number };

type AlertResponse = { mode?: string; saved?: boolean; record?: { phone?: string } };
type SavedAlert = { phone: string; roles: string; emirate: string; frequency: "daily" | "weekly"; savedAt: number; mode: string };

const ALERT_KEY = "cvgulfpro.whatsappAlert";
const EMIRATES = ["Dubai", "Abu Dhabi", "Sharjah", "Ajman", "Ras Al Khaimah", "Fujairah", "Umm Al Quwain", "United Arab Emirates"] as const;

/** Normalise UAE mobile numbers: 050…, 971…, 00971…, +971… → +9715XXXXXXXX (or "" if invalid). */
export function normaliseUaeMobile(value: string): string {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = "971" + digits.slice(1);
  if (digits.length === 9 && digits.startsWith("5")) digits = "971" + digits;
  if (!/^9715\d{8}$/.test(digits)) return "";
  return "+" + digits;
}

function readSavedAlert(): SavedAlert | null {
  try {
    const raw = localStorage.getItem(ALERT_KEY);
    return raw ? (JSON.parse(raw) as SavedAlert) : null;
  } catch {
    return null;
  }
}

export function WhatsAppJobAlerts({ defaultRole = "" }: { defaultRole?: string }) {
  const { locale } = useLocale();
  const copy = memberToolsCopy(locale);
  const { whatsappConfigured } = usePlatformStatus();
  const [phone, setPhone] = useState("+971");
  const [roles, setRoles] = useState(defaultRole);
  const [emirate, setEmirate] = useState("Dubai");
  const [frequency, setFrequency] = useState<"daily" | "weekly">("weekly");
  const [consent, setConsent] = useState(false);
  const [alertNote, setAlertNote] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<SavedAlert | null>(null);

  useEffect(() => {
    const existing = readSavedAlert();
    if (existing) {
      setSaved(existing);
      setPhone(existing.phone);
      if (existing.roles) setRoles(existing.roles);
      if (existing.emirate) setEmirate(existing.emirate);
      if (existing.frequency) setFrequency(existing.frequency);
    }
  }, []);

  async function save() {
    setError(null);
    setAlertNote(null);
    const normalised = normaliseUaeMobile(phone);
    if (!normalised) {
      setError(copy.invalidPhone);
      return;
    }
    if (roles.trim().length < 2) {
      setError(copy.needRole);
      return;
    }
    if (!consent) {
      setError(copy.needConsent);
      return;
    }
    setBusy(true);
    try {
      const result = await postAi<AlertResponse>("/api/alerts/whatsapp", {
        phone: normalised,
        roles: roles.trim(),
        emirate,
        frequency,
        active: true,
      });
      const record: SavedAlert = {
        phone: result.record?.phone || normalised,
        roles: roles.trim(),
        emirate,
        frequency,
        savedAt: Date.now(),
        mode: result.mode || "demo",
      };
      try {
        localStorage.setItem(ALERT_KEY, JSON.stringify(record));
      } catch {
        // Storage may be unavailable in private browsing; confirmation still shows.
      }
      setSaved(record);
      setPhone(record.phone);
      setAlertNote(
        result.mode === "live" && result.saved
          ? copy.savedLive(frequency, record.roles)
          : copy.savedPending(record.phone, frequency, copy.emirates[record.emirate as keyof typeof copy.emirates] ?? record.emirate),
      );
    } catch (caught) {
      setError(publicError(caught));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    const existing = saved;
    setBusy(true);
    setError(null);
    try {
      if (existing?.mode === "live") {
        await fetch("/api/alerts/whatsapp", {
          method: "DELETE",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ phone: existing.phone }),
        });
      }
    } catch {
      // Local removal still proceeds.
    }
    try {
      localStorage.removeItem(ALERT_KEY);
    } catch {
      // ignore
    }
    setSaved(null);
    setAlertNote(copy.removed);
    setConsent(false);
    setBusy(false);
  }

  if (!whatsappConfigured) {
    return (
      <div id="whatsapp-alerts">
        <h2 className="font-display mt-0 text-2xl">{copy.alertsTitle}</h2>
        <p className="text-sm text-navy-900/70">{copy.comingSoon}</p>
      </div>
    );
  }

  return (
    <div id="whatsapp-alerts">
      <h2 className="font-display mt-0 text-2xl">{copy.alertsTitle}</h2>
      <p className="text-sm text-navy-900/70">{copy.alertsLede}</p>
      <label className="mt-3 block text-sm">
        <span className="text-[10px] font-bold tracking-wider uppercase">{copy.phone}</span>
        <input className="control mt-1" dir="ltr" inputMode="tel" autoComplete="tel" placeholder="+971 50 123 4567" value={phone} onChange={(event) => setPhone(event.target.value)} />
      </label>
      <label className="mt-3 block text-sm">
        <span className="text-[10px] font-bold tracking-wider uppercase">{copy.roles}</span>
        <input className="control mt-1" dir="auto" placeholder={copy.rolesPlaceholder} value={roles} onChange={(event) => setRoles(event.target.value)} />
      </label>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        <label className="block text-sm">
          <span className="text-[10px] font-bold tracking-wider uppercase">{copy.emirate}</span>
          <select className="control mt-1" value={emirate} onChange={(event) => setEmirate(event.target.value)}>
            {EMIRATES.map((item) => <option key={item} value={item}>{copy.emirates[item]}</option>)}
          </select>
        </label>
        <label className="block text-sm">
          <span className="text-[10px] font-bold tracking-wider uppercase">{copy.frequency}</span>
          <select className="control mt-1" value={frequency} onChange={(event) => setFrequency(event.target.value === "daily" ? "daily" : "weekly")}>
            <option value="weekly">{copy.weekly}</option>
            <option value="daily">{copy.daily}</option>
          </select>
        </label>
      </div>
      <label className="mt-3 flex items-start gap-2 text-xs text-navy-900/70">
        <input type="checkbox" className="mt-0.5" checked={consent} onChange={(event) => setConsent(event.target.checked)} />
        <span>{copy.consent}</span>
      </label>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className="rounded-xl bg-gold-600 px-4 py-2 text-sm font-semibold text-navy-950 disabled:opacity-60" disabled={busy} onClick={() => void save()}>
          {busy ? copy.saving : saved ? copy.update : copy.save}
        </button>
        {saved && (
          <button type="button" className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-navy-900 ring-1 ring-black/10" disabled={busy} onClick={() => void remove()}>
            {copy.remove}
          </button>
        )}
      </div>
      {error && <p role="alert" className="mt-3 text-sm text-red-800">{error}</p>}
      {alertNote && <p role="status" className="mt-3 text-sm text-navy-900">{alertNote}</p>}
      {saved && !alertNote && (
        <p className="mt-3 text-sm text-navy-900/70">
          {copy.savedAlert} {saved.phone} · {saved.roles} · {copy.emirates[saved.emirate as keyof typeof copy.emirates] ?? saved.emirate} · {saved.frequency === "daily" ? copy.daily : copy.weekly}
        </p>
      )}
    </div>
  );
}

export function MemberTools({ cv }: { cv: CV | null }) {
  const { locale, t } = useLocale();
  const copy = memberToolsCopy(locale);
  const [jobs, setJobs] = useState<JobResponse | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  function matchBody(page: number) {
    return {
      role: cv?.targetRole || cv?.headline || "professional",
      emirate: "United Arab Emirates",
      summary: cv?.summary,
      skills: cv?.skills,
      headline: cv?.headline,
      language: cv?.cvLanguage,
      limit: 10,
      page,
    };
  }

  async function find() {
    if (!cv) return;
    setBusy(true);
    setNote(null);
    try {
      const result = await postAi<JobResponse>("/api/jobs/match", matchBody(1));
      setJobs(result);
      setNote(result.mode === "setup" ? copy.setup : result.jobs.length ? copy.found : copy.none);
    } catch (caught) {
      setNote(publicError(caught));
    } finally {
      setBusy(false);
    }
  }

  async function loadMore() {
    if (!cv || !jobs?.hasMore || loadingMore) return;
    setLoadingMore(true);
    try {
      const next = await postAi<JobResponse>("/api/jobs/match", matchBody((jobs.page ?? 1) + 1));
      setJobs({ ...next, jobs: [...jobs.jobs, ...next.jobs] });
    } catch (caught) {
      setNote(publicError(caught));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <section className="grid gap-6 rounded-2xl bg-white p-6 ring-1 ring-black/5 md:grid-cols-2">
      <div>
        <h2 className="font-display mt-0 text-2xl">{copy.liveJobs}</h2>
        {cv ? (
          <>
            <p className="text-sm text-navy-900/60">{copy.matched}</p>
            <button type="button" className="mt-3 rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-sand-50" disabled={busy} onClick={() => void find()}>{busy ? copy.searching : copy.findRoles}</button>
            {note && <p className="mt-3 text-sm text-navy-900/70">{note}</p>}
            <ul className="mt-3 space-y-2">
              {jobs?.jobs.map((job) => (
                <li key={job.applyUrl || job.url} className="rounded-xl bg-sand-50 p-3 text-sm">
                  <a href={job.applyUrl || job.url} target="_blank" rel="noopener noreferrer" className="font-semibold text-navy-900">{job.title}</a>
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs text-navy-900/50">
                    {(job.sources?.length ? job.sources : [job.source]).map((badge) => (
                      <span key={badge} className="rounded-full bg-navy-900 px-2 py-0.5 text-sand-50">{badge === "Gulf Careers" || badge === "Edarabia" ? t(`jobs.badge.${badge}`) : badge}</span>
                    ))}
                    {job.score != null ? <span>{job.score}%{copy.match}</span> : null}
                  </div>
                  {job.why && <p className="mb-0">{job.why}</p>}
                </li>
              ))}
            </ul>
            {jobs?.hasMore && (
              <button type="button" className="mt-3 rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-sand-50" disabled={loadingMore} onClick={() => void loadMore()}>
                {loadingMore ? t("jobs.loadingMore") : t("jobs.loadMore")}
              </button>
            )}
          </>
        ) : (
          <>
            <p className="text-sm text-navy-900/60">{copy.buildCv}</p>
            <a href="/builder" className="mt-3 inline-block rounded-xl bg-navy-900 px-4 py-2 text-sm font-semibold text-sand-50">{copy.openBuilder}</a>
          </>
        )}
      </div>
      <WhatsAppJobAlerts defaultRole={cv?.targetRole || cv?.headline || ""} />
    </section>
  );
}
