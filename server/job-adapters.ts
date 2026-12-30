import {
  detectVisaSponsorship,
  formatSalary,
  inferPlace,
  jobId,
  normaliseJobType,
  parseSalary,
  sourceLabel,
} from "./job-normalize.js";
import { createGulfCareersAdapter } from "./job-gulfcareers.js";
import { boardNameFromUrl, decodeEntities, isIndividualUaePosting, stripTags, uaeMention } from "./job-posting.js";
import { COUNTRY_META, type AggregatedJob, type JobAdapter, type JobSearchQuery } from "./job-types.js";

function timeoutMs() {
  const raw = Number(process.env.JOBS_SOURCE_TIMEOUT_MS ?? 8000);
  return Number.isFinite(raw) && raw >= 50 ? raw : 8000;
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
    if (query.country !== "UAE") {
      throw Object.assign(new Error("not_covered"), { skip: true, reason: "not_covered" });
    }
    const host = COUNTRY_META[query.country].joobleHost;
    const response = await fetch(`https://${host}/api/${encodeURIComponent(key)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        keywords: query.keywords,
        location: locationFor(query),
        page: 1,
        ResultOnPage: 20,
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
      date_posted: "all",
    });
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

const LINKEDIN_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

export function parseLinkedInCards(html: string, countryHint: JobSearchQuery["country"] = "UAE"): AggregatedJob[] {
  const jobs: AggregatedJob[] = [];
  const cards = html.split(/data-entity-urn="urn:li:jobPosting:/).slice(1);
  for (const card of cards) {
    const id = card.split('"')[0]?.trim();
    if (!id || !/^\d+$/.test(id)) continue;
    const title = stripTags(card.match(/base-search-card__title">([\s\S]*?)<\/h3>/)?.[1] ?? "");
    const company = stripTags(card.match(/base-search-card__subtitle">([\s\S]*?)<\/h4>/)?.[1] ?? "");
    const location = stripTags(card.match(/job-search-card__location">([\s\S]*?)<\/span>/)?.[1] ?? "");
    const salary = stripTags(card.match(/job-search-card__salary-info">([\s\S]*?)<\/span>/)?.[1] ?? "");
    const posted = card.match(/datetime="(\d{4}-\d{2}-\d{2})"/)?.[1] ?? "";
    if (!title) continue;
    if (countryHint === "UAE" && location && !uaeMention.test(location)) continue;
    const mapped = baseJob({
      title,
      company,
      location,
      applyUrl: `https://www.linkedin.com/jobs/view/${id}/`,
      source: "LinkedIn",
      snippet: [company, location, posted ? `Posted ${posted}` : ""].filter(Boolean).join(" · "),
      salaryRaw: salary,
      postedAt: posted || null,
      countryHint,
    });
    if (mapped) jobs.push(mapped);
  }
  return jobs;
}

export const linkedInAdapter: JobAdapter = {
  id: "linkedin",
  label: "LinkedIn",
  configured: () => true,
  async search(query, signal) {
    const location = locationFor(query);
    const url =
      "https://www.linkedin.com/jobs-guest/jobs/api/seeMoreJobPostings/search?keywords=" +
      encodeURIComponent(query.keywords) +
      "&location=" +
      encodeURIComponent(location) +
      "&start=0";
    const response = await fetch(url, {
      headers: { "User-Agent": LINKEDIN_UA, "Accept-Language": "en-US,en;q=0.9", Accept: "text/html" },
      signal,
    });
    if (response.status === 429) throw new Error("linkedin_429");
    if (!response.ok) throw new Error(`linkedin_${response.status}`);
    const html = await response.text();
    if (!html.includes("jobPosting") && html.trim().startsWith("{")) throw new Error("malformed");
    return parseLinkedInCards(html, query.country);
  },
};

type RawRow = { url?: string; title?: string; description?: string };

async function runFirecrawlQuery(key: string, query: string, limit: number, signal: AbortSignal) {
  const response = await fetch("https://api.firecrawl.dev/v2/search", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query, limit }),
    signal,
  });
  if (response.status === 429) throw new Error("firecrawl_429");
  if (!response.ok) throw new Error(`firecrawl_${response.status}`);
  const payload = asRecord(await readJson(response));
  if (!payload) throw new Error("malformed");
  const data = payload.data;
  const rows = Array.isArray(data) ? data : Array.isArray(asRecord(data)?.web) ? (asRecord(data)?.web as RawRow[]) : null;
  if (!rows) throw new Error("malformed");
  return rows as RawRow[];
}

function cleanBoardTitle(title: string) {
  return title
    .replace(/\s*[|\-–—]\s*(?:LinkedIn|Bayt\.com|Bayt|GulfTalent|Naukrigulf|Indeed\.com|Indeed|Glassdoor|Dubizzle).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function companyFromTitle(rawTitle: string) {
  const title = cleanBoardTitle(rawTitle);
  const hiring = title.match(/^(.+?)\s+hiring\s+(.+?)(?:\s+in\s+.+)?$/i);
  if (hiring) return { company: hiring[1]!.trim(), title: hiring[2]!.trim() };
  const atMatch = title.match(/^(.{3,}?)\s+at\s+(.+?)(?:\s+[—–-]\s+.+)?$/i);
  if (atMatch && !/\b(based|looking)\b/i.test(atMatch[2]!)) {
    const company = atMatch[2]!.replace(/\s+[—–-]\s+.*$/, "").trim();
    return { company, title: atMatch[1]!.trim() };
  }
  return { company: "", title };
}

export const firecrawlAdapter: JobAdapter = {
  id: "firecrawl",
  label: "Web",
  configured: () => Boolean(process.env.FIRECRAWL_API_KEY?.trim()),
  async search(query, signal) {
    const key = process.env.FIRECRAWL_API_KEY?.trim();
    if (!key) return [];
    const place = query.country === "UAE" && query.emirate && !/united arab emirates|^uae$/i.test(query.emirate)
      ? query.emirate
      : query.country === "UAE"
        ? 'Dubai OR "Abu Dhabi" OR UAE'
        : locationFor(query);
    const q1 = `${query.keywords} ${place} site:linkedin.com/jobs/view OR site:ae.indeed.com/viewjob`;
    const q2 = `${query.keywords} ${place} site:bayt.com/en/uae/jobs OR site:gulftalent.com/uae/jobs OR site:naukrigulf.com OR site:glassdoor.ae/job-listing`;
    const rows = [...(await runFirecrawlQuery(key, q1, 20, signal))];
    if (rows.length < 5) rows.push(...(await runFirecrawlQuery(key, q2, 10, signal)));
    const jobs: AggregatedJob[] = [];
    const seen = new Set<string>();
    for (const item of rows) {
      const url = item.url?.trim() ?? "";
      const title = decodeEntities(item.title?.trim() ?? "");
      const snippet = decodeEntities(item.description ?? "");
      if (!url || !title || seen.has(url)) continue;
      if (query.country === "UAE" && !isIndividualUaePosting({ url, title, snippet })) continue;
      if (query.country !== "UAE" && !/^https?:\/\//i.test(url)) continue;
      seen.add(url);
      const split = companyFromTitle(title);
      const mapped = baseJob({
        title: split.title,
        company: split.company,
        location: `${split.title} ${snippet} ${place}`,
        applyUrl: url,
        source: boardNameFromUrl(url),
        snippet,
        countryHint: query.country,
      });
      if (mapped) jobs.push(mapped);
    }
    return jobs;
  },
};

export const gulfCareersAdapter: JobAdapter = createGulfCareersAdapter(baseJob);

export const JOB_ADAPTERS: JobAdapter[] = [
  linkedInAdapter,
  firecrawlAdapter,
  joobleAdapter,
  jsearchAdapter,
  gulfCareersAdapter,
];

export function configuredAdapters() {
  return JOB_ADAPTERS.filter((adapter) => adapter.configured());
}

export function skippedAdapters() {
  return JOB_ADAPTERS.filter((adapter) => !adapter.configured());
}

export function jobsConfigured() {
  return configuredAdapters().length > 0;
}
