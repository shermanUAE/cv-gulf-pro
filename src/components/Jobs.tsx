import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { SiteFooter, SiteHeader, PhotoBanner } from "./SiteHeader";
import { Button } from "./ui/button";
import { postAi } from "../lib/ai-client";
import { publicError } from "../lib/public-error";
import { loadDraftState } from "../lib/drafts";
import { useLocale } from "../lib/i18n";

const MemberTools = lazy(() => import("./MemberTools").then((mod) => ({ default: mod.MemberTools })));

type JobCard = {
  id?: string;
  title: string;
  url: string;
  applyUrl?: string;
  source: string;
  sources?: string[];
  snippet: string;
  company?: string;
  emirate?: string;
  location?: string;
  country?: string;
  salary?: string;
  workMode?: string;
  jobType?: string;
  visaSponsorship?: true | false | "unknown";
};

type Search = {
  mode: "setup" | "live";
  jobs: JobCard[];
  notice?: string;
  total?: number;
  page?: number;
  hasMore?: boolean;
};

const COUNTRIES = ["UAE", "KSA", "Qatar", "Kuwait", "Bahrain", "Oman"] as const;
const EMIRATES = ["Dubai", "Abu Dhabi", "Sharjah", "Ajman", "Ras Al Khaimah", "Fujairah", "Umm Al Quwain"];
const RECENCY = ["24h", "3d", "7d", "30d"] as const;
const JOB_TYPES = ["full-time", "part-time", "contract", "internship", "temporary", "remote"] as const;
const SOURCES = ["Jooble", "Indeed", "LinkedIn", "Bayt", "GulfTalent", "NaukriGulf", "Glassdoor", "Dubizzle", "Gulf Careers", "Edarabia"];

function sourceBadgeLabel(source: string, t: ReturnType<typeof useLocale>["t"]) {
  if (source === "Gulf Careers" || source === "Edarabia") return t(`jobs.badge.${source}`);
  return source;
}

export function Jobs() {
  const { t } = useLocale();
  const cv = useMemo(() => {
    const state = loadDraftState();
    return state.drafts.find((draft) => draft.id === state.activeId)?.cv;
  }, []);
  const chips = [
    { label: t("jobs.chip.freshers"), query: "Fresh Graduate trainee" },
    { label: t("jobs.chip.teachers"), query: "English Teacher" },
    { label: t("jobs.chip.healthcare"), query: "nurse" },
    { label: t("jobs.chip.hospitality"), query: "waiter barista" },
    { label: t("jobs.chip.tech"), query: "Software Engineer" },
    { label: t("jobs.chip.finance"), query: "Finance Manager" },
    { label: t("jobs.chip.drivers"), query: "delivery rider driver" },
  ];
  const [role, setRole] = useState(cv?.targetRole || cv?.headline || "");
  const [country, setCountry] = useState<(typeof COUNTRIES)[number]>("UAE");
  const [emirate, setEmirate] = useState("Dubai");
  const [salaryMin, setSalaryMin] = useState("");
  const [recency, setRecency] = useState("");
  const [jobType, setJobType] = useState("");
  const [source, setSource] = useState("");
  const [result, setResult] = useState<Search | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const pageSize = 10;

  function searchBody(next: string, page: number) {
    return {
      role: next,
      country,
      emirate: country === "UAE" ? emirate : country,
      recency,
      jobType,
      source,
      salaryMin: salaryMin.trim() ? Number(salaryMin) : null,
      limit: pageSize,
      page,
    };
  }

  useEffect(() => {
    const shell = document.getElementById("jobs-lcp-shell");
    if (!shell) return;
    let timer = 0;
    const hide = () => {
      shell.classList.add("is-fading");
      timer = window.setTimeout(() => {
        shell.hidden = true;
      }, 180);
    };
    if (document.fonts?.ready) void document.fonts.ready.then(hide);
    else hide();
    return () => window.clearTimeout(timer);
  }, []);

  async function search(next = role) {
    setBusy(true);
    setError(null);
    try {
      setResult(await postAi<Search>("/api/jobs/search", searchBody(next, 1)));
    } catch (caught) {
      setError(publicError(caught));
    } finally {
      setBusy(false);
    }
  }

  async function loadMore() {
    if (!result?.hasMore || loadingMore) return;
    setLoadingMore(true);
    setError(null);
    try {
      const nextPage = (result.page ?? 1) + 1;
      const next = await postAi<Search>("/api/jobs/search", searchBody(role, nextPage));
      setResult({
        ...next,
        jobs: [...result.jobs, ...next.jobs],
      });
    } catch (caught) {
      setError(publicError(caught));
    } finally {
      setLoadingMore(false);
    }
  }

  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <div className="jobs-page-banner">
        <PhotoBanner image="/images/dubai-difc-parallax.webp" title={t("jobs.pageTitle")} lede={t("jobs.pageLede")} priority />
      </div>
      <div className="mx-auto grid max-w-6xl gap-8 px-6 py-10">
        <section className="rounded-2xl bg-white p-6 ring-1 ring-black/5">
          <div className="mb-4 flex flex-wrap gap-2">
            {chips.map((chip) => (
              <button
                key={chip.label}
                type="button"
                className="rounded-full bg-sand-100 px-3 py-2 text-xs font-semibold"
                onClick={() => {
                  setRole(chip.query);
                  void search(chip.query);
                }}
              >
                {chip.label}
              </button>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <label className="text-sm md:col-span-2">
              <span className="text-[10px] font-bold tracking-wider uppercase">{t("jobs.role")}</span>
              <input className="control mt-1" value={role} onChange={(event) => setRole(event.target.value)} />
            </label>
            <label className="text-sm">
              <span className="text-[10px] font-bold tracking-wider uppercase">{t("jobs.country")}</span>
              <select className="control mt-1" value={country} onChange={(event) => setCountry(event.target.value as (typeof COUNTRIES)[number])}>
                {COUNTRIES.map((item) => (
                  <option key={item} value={item}>
                    {t(`jobs.country.${item}`)}
                  </option>
                ))}
              </select>
            </label>
            {country === "UAE" && (
              <label className="text-sm">
                <span className="text-[10px] font-bold tracking-wider uppercase">{t("jobs.emirate")}</span>
                <select className="control mt-1" value={emirate} onChange={(event) => setEmirate(event.target.value)}>
                  <option value="United Arab Emirates">{t("jobs.any")}</option>
                  {EMIRATES.map((item) => (
                    <option key={item} value={item}>
                      {t(`jobs.emirate.${item}` as "jobs.emirate.Dubai")}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="text-sm">
              <span className="text-[10px] font-bold tracking-wider uppercase">{t("jobs.salary")}</span>
              <input className="control mt-1" inputMode="numeric" value={salaryMin} onChange={(event) => setSalaryMin(event.target.value)} />
            </label>
            <label className="text-sm">
              <span className="text-[10px] font-bold tracking-wider uppercase">{t("jobs.recency")}</span>
              <select className="control mt-1" value={recency} onChange={(event) => setRecency(event.target.value)}>
                <option value="">{t("jobs.any")}</option>
                {RECENCY.map((item) => (
                  <option key={item} value={item}>
                    {t(`jobs.recency.${item}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-[10px] font-bold tracking-wider uppercase">{t("jobs.jobType")}</span>
              <select className="control mt-1" value={jobType} onChange={(event) => setJobType(event.target.value)}>
                <option value="">{t("jobs.any")}</option>
                {JOB_TYPES.map((item) => (
                  <option key={item} value={item}>
                    {t(`jobs.type.${item}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm">
              <span className="text-[10px] font-bold tracking-wider uppercase">{t("jobs.source")}</span>
              <select className="control mt-1" value={source} onChange={(event) => setSource(event.target.value)}>
                <option value="">{t("jobs.any")}</option>
                {SOURCES.map((item) => (
                  <option key={item} value={item}>
                    {sourceBadgeLabel(item, t)}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <Button className="mt-4 h-auto rounded-xl bg-navy-900 px-5 py-3 text-sand-50" disabled={busy || !role.trim()} onClick={() => void search()}>
            {busy ? t("jobs.searching") : t("jobs.search")}
          </Button>
          {error && <p className="mt-3 text-sm text-red-800">{error}</p>}
          {busy && (
            <ul className="mt-4 grid gap-3 md:grid-cols-2" aria-hidden="true">
              {[0, 1, 2, 3].map((item) => (
                <li key={item} className="h-28 animate-pulse rounded-xl bg-sand-100" />
              ))}
            </ul>
          )}
          {result?.mode === "setup" && <p className="mt-4 text-sm text-navy-900/70">{t("jobs.setup")}</p>}
          {result?.mode === "live" && result.jobs.length === 0 && <p className="mt-4 text-sm">{result.notice || t("jobs.empty")}</p>}
          {result?.mode === "live" && result.jobs.length > 0 && (
            <p className="mt-4 text-sm text-navy-900/60">
              {result.total ?? result.jobs.length} {t("jobs.found")}
            </p>
          )}
          <ul className="mt-4 grid gap-3 md:grid-cols-2">
            {result?.jobs.map((job) => {
              const href = job.applyUrl || job.url;
              const badges = job.sources?.length ? job.sources : [job.source];
              return (
                <li key={job.id || href} className="flex flex-col rounded-xl bg-sand-50 p-4">
                  <a className="font-semibold" href={href} target="_blank" rel="noopener noreferrer">
                    {job.title}
                  </a>
                  {job.company && <div className="text-sm text-navy-900/80">{job.company}</div>}
                  <div className="mt-1 flex flex-wrap gap-1.5 text-xs text-navy-900/60">
                    {(job.emirate || job.location) && <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-black/5">{job.emirate || job.location}</span>}
                    {job.salary && <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-black/5">{job.salary}</span>}
                    {job.workMode && <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-black/5">{job.workMode}</span>}
                    {job.jobType && <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-black/5">{job.jobType}</span>}
                    {badges.map((badge) => (
                      <span key={badge} className="rounded-full bg-navy-900 px-2 py-0.5 text-sand-50">
                        {sourceBadgeLabel(badge, t)}
                      </span>
                    ))}
                    {job.visaSponsorship === true && <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-black/5">{t("jobs.visaYes")}</span>}
                    {job.visaSponsorship === false && <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-black/5">{t("jobs.visaNo")}</span>}
                    {job.visaSponsorship === "unknown" && <span className="rounded-full bg-white px-2 py-0.5 ring-1 ring-black/5">{t("jobs.visaUnknown")}</span>}
                  </div>
                  {job.snippet && !(job.company && job.snippet.startsWith(job.company)) && <p className="mb-0 mt-2 text-sm text-navy-900/70">{job.snippet}</p>}
                  <a className="mt-3 inline-block text-sm font-semibold text-gold-700 underline" href={href} target="_blank" rel="noopener noreferrer">
                    {t("jobs.apply")}
                  </a>
                </li>
              );
            })}
          </ul>
          {result?.mode === "live" && result.hasMore && (
            <Button className="mt-4 h-auto rounded-xl bg-navy-900 px-5 py-3 text-sand-50" disabled={loadingMore} onClick={() => void loadMore()}>
              {loadingMore ? t("jobs.loadingMore") : t("jobs.loadMore")}
            </Button>
          )}
        </section>
        <Suspense fallback={<div className="h-40 animate-pulse rounded-2xl bg-white" />}>
          <MemberTools cv={cv ?? null} />
        </Suspense>
      </div>
      <SiteFooter />
    </div>
  );
}
