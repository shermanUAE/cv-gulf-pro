import {
  detectVisaSponsorship,
  formatSalary,
  inferPlace,
  jobId,
  normaliseJobType,
  parseSalary,
  sourceLabel,
} from "./job-normalize.js";
import { COUNTRY_META, type AggregatedJob, type JobAdapter, type JobSearchQuery } from "./job-types.js";

function timeoutMs() {
  const raw = Number(process.env.JOBS_SOURCE_TIMEOUT_MS ?? 8000);
  return Number.isFinite(raw) && raw >= 200 ? raw : 8000;
}

export function sourceTimeoutMs() {
  return timeoutMs();
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error("malformed");
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown) {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
}

function locationFor(query: JobSearchQuery) {
  if (query.country === "UAE" && query.emirate && !/united arab emirates|^uae$/i.test(query.emirate)) {
    return `${query.emirate}, United Arab Emirates`;
  }
  if (query.country === "UAE") return "United Arab Emirates";
  if (query.country === "KSA") return "Saudi Arabia";
  return query.country;
}

function baseJob(partial: {
  title: string;
  company: string;
  location: string;
  applyUrl: string;
  source: string;
  snippet: string;
  salaryRaw?: string | number | null;
  salaryMin?: number | null;
  salaryMax?: number | null;
  currency?: string | null;
  period?: string | null;
  postedAt?: string | null;
  jobType?: string;
  countryHint: JobSearchQuery["country"];
}): AggregatedJob | null {
  const title = partial.title.trim();
  const applyUrl = partial.applyUrl.trim();
  if (!title || !/^https?:\/\//i.test(applyUrl)) return null;
  const place = inferPlace(partial.location, partial.countryHint);
  const salary =
    partial.salaryMin != null || partial.salaryMax != null
      ? {
          min: partial.salaryMin ?? null,
          max: partial.salaryMax ?? partial.salaryMin ?? null,
          currency: partial.currency ?? COUNTRY_META[partial.countryHint].currency,
          period: (partial.period as AggregatedJob["salary"]["period"]) ?? null,
        }
      : parseSalary(partial.salaryRaw, partial.currency ?? COUNTRY_META[partial.countryHint].currency);
  const source = sourceLabel(partial.source);
  const snippet = partial.snippet.replace(/\s+/g, " ").trim().slice(0, 280);
  return {
    id: jobId(source, applyUrl, title, partial.company),
    title,
    company: partial.company.trim(),
    location: partial.location.trim() || place.emirate,
    emirate: place.emirate,
    country: place.country,
    salary,
    salaryLabel: formatSalary(salary),
    postedAt: partial.postedAt || null,
    jobType: normaliseJobType(partial.jobType),
    source,
    sources: [source],
    applyUrl,
    visaSponsorship: detectVisaSponsorship(`${title} ${snippet} ${partial.company}`),
    snippet,
    workMode: /remote/i.test(`${title} ${snippet} ${partial.jobType}`) ? "Remote" : "",
  };
}

export const joobleAdapter: JobAdapter = {
  id: "jooble",
  label: "Jooble",
  configured: () => Boolean(process.env.JOOBLE_API_KEY?.trim()),
  async search(query, signal) {
    const key = process.env.JOOBLE_API_KEY?.trim();
    if (!key) return [];
    const host = COUNTRY_META[query.country].joobleHost;
    const response = await fetch(`https://${host}/api/${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        keywords: query.keywords,
        location: locationFor(query),
        page: 1,
        ResultOnPage: Math.min(20, Math.max(query.limit, 10)),
        companysearch: false,
      }),
      signal,
    });
    if (!response.ok) throw new Error(`jooble_${response.status}`);
    const payload = asRecord(await readJson(response));
    if (!payload || !Array.isArray(payload.jobs)) throw new Error("malformed");
    const jobs: AggregatedJob[] = [];
    for (const row of payload.jobs) {
      const item = asRecord(row);
      if (!item) continue;
      const mapped = baseJob({
        title: asString(item.title),
        company: asString(item.company),
        location: asString(item.location),
        applyUrl: asString(item.link),
        source: asString(item.source) || "Jooble",
        snippet: asString(item.snippet),
        salaryRaw: asString(item.salary),
        postedAt: asString(item.updated) || null,
        jobType: asString(item.type),
        countryHint: query.country,
      });
      if (mapped) jobs.push(mapped);
    }
    return jobs;
  },
};

function jsearchDatePosted(recency: JobSearchQuery["recency"]) {
  if (recency === "24h") return "today";
  if (recency === "3d") return "3days";
  if (recency === "7d") return "week";
  if (recency === "30d") return "month";
  return "all";
}

function jsearchEmployment(jobType: JobSearchQuery["jobType"]) {
  if (jobType === "full-time") return "FULLTIME";
  if (jobType === "part-time") return "PARTTIME";
  if (jobType === "contract") return "CONTRACTOR";
  if (jobType === "internship") return "INTERN";
  return "";
}

export const jsearchAdapter: JobAdapter = {
  id: "jsearch",
  label: "Google for Jobs",
  configured: () => Boolean(process.env.RAPIDAPI_KEY?.trim()),
  async search(query, signal) {
    const key = process.env.RAPIDAPI_KEY?.trim();
    if (!key) return [];
    const params = new URLSearchParams({
      query: `${query.keywords} in ${locationFor(query)}`,
      country: COUNTRY_META[query.country].iso,
      page: "1",
      num_pages: "1",
      date_posted: jsearchDatePosted(query.recency),
    });
    const employment = jsearchEmployment(query.jobType);
    if (employment) params.set("employment_types", employment);
    if (query.jobType === "remote") params.set("work_from_home", "true");
    const response = await fetch(`https://jsearch.p.rapidapi.com/search?${params.toString()}`, {
      method: "GET",
      headers: {
        "X-RapidAPI-Key": key,
        "X-RapidAPI-Host": "jsearch.p.rapidapi.com",
      },
      signal,
    });
    if (!response.ok) throw new Error(`jsearch_${response.status}`);
    const payload = asRecord(await readJson(response));
    const rows = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(asRecord(payload?.data)?.jobs)
        ? (asRecord(payload?.data)?.jobs as unknown[])
        : null;
    if (!payload || !rows) throw new Error("malformed");
    const jobs: AggregatedJob[] = [];
    for (const row of rows) {
      const item = asRecord(row);
      if (!item) continue;
      const city = asString(item.job_city);
      const state = asString(item.job_state);
      const country = asString(item.job_country);
      const mapped = baseJob({
        title: asString(item.job_title),
        company: asString(item.employer_name),
        location: [city, state, country].filter(Boolean).join(", "),
        applyUrl: asString(item.job_apply_link) || asString(item.job_google_link),
        source: asString(item.job_publisher) || "Google for Jobs",
        snippet: asString(item.job_description),
        salaryMin: typeof item.job_min_salary === "number" ? item.job_min_salary : null,
        salaryMax: typeof item.job_max_salary === "number" ? item.job_max_salary : null,
        currency: asString(item.job_salary_currency) || null,
        period: asString(item.job_salary_period).toLowerCase() || null,
        postedAt: asString(item.job_posted_at_datetime_utc) || null,
        jobType: asString(item.job_employment_type),
        countryHint: query.country,
      });
      if (mapped) jobs.push(mapped);
    }
    return jobs;
  },
};

export const JOB_ADAPTERS: JobAdapter[] = [joobleAdapter, jsearchAdapter];

export function configuredAdapters() {
  return JOB_ADAPTERS.filter((adapter) => adapter.configured());
}

export function jobsConfigured() {
  return configuredAdapters().length > 0;
}
