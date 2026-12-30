import { z } from "zod";
import { grokJson, extractJsonText } from "./grok.js";
import { json, post } from "./http.js";
import { aggregateJobs, normaliseSearchQuery } from "./job-aggregator.js";
import { jobsConfigured } from "./job-adapters.js";
import type { AggregatedJob } from "./job-types.js";
import { platformStatus } from "./status.js";

const SearchInput = z.object({
  role: z.string().trim().min(1).max(4000),
  description: z.string().max(8000).default(""),
  emirate: z.string().max(80).default("United Arab Emirates"),
  country: z.string().max(40).default(""),
  recency: z.string().max(8).default(""),
  jobType: z.string().max(20).default(""),
  salaryMin: z.number().nonnegative().nullable().optional(),
  source: z.string().max(40).default(""),
  limit: z.number().int().min(1).max(40).default(10),
});

export type LiveJob = {
  id: string;
  title: string;
  company: string;
  emirate: string;
  location: string;
  country: string;
  salary: string;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryPeriod: string | null;
  workMode: string;
  url: string;
  applyUrl: string;
  source: string;
  sources: string[];
  snippet: string;
  requirements: string;
  postedAt: string | null;
  jobType: string;
  visaSponsorship: true | false | "unknown";
  score: number | null;
  why: string;
  missing: string[];
};

export type JobSearchResponse = {
  firecrawlConfigured: boolean;
  jobsConfigured: boolean;
  mode: "setup" | "live";
  aiConfigured: boolean;
  jobs: LiveJob[];
  notice: string;
  cached?: boolean;
};

const uaeMention = /dubai|abu dhabi|sharjah|ajman|ras al khaimah|fujairah|umm al quwain|al ain|difc|adgm|jafza|dmcc|united arab emirates|\buae\b/i;
const foreignLocation = /\buganda\b|\bindia\b|\bunited states\b|\busa\b|\bu\.s\.\b|\bunited kingdom\b|\bcanada\b|\bnigeria\b|\bkenya\b|\bsouth africa\b|\bpakistan\b|\bphilippines\b|\baustralia\b|\bgermany\b|\bfrance\b|\bkampala\b|\blagos\b|\bnairobi\b|\bmumbai\b|\blondon\b|\bnew york\b/i;
const directoryNoise = /linkedin\.com\/jobs\/search|indeed\.com\/jobs\?|\/jobs\/search|\/job-search|[?&]q=|naukrigulf\.com\/search|glassdoor\.[a-z.]+\/Job\/.+SRCH/i;
const listicleTitle = /\bjobs?\s+in\b|^\s*\d[\d,]*\+?\s|\bvacancies\b|\bjob openings\b|\bjobs?\s*[-–|]\s*\d|\b\d[\d,]*\+?\s+(?:\w+\s+){0,4}jobs\b/i;
const bulkVacancies = /\b\d{2,}\s+vacancies\b|101 vacancies/i;

function hostOfUrl(url: string) {
  return new URL(url).hostname.replace(/^www\./, "");
}

/** Keep individual UAE vacancy pages and drop other countries, directories, and category lists. */
export function isIndividualUaePosting(job: { url: string; title: string; snippet?: string }) {
  const url = job.url.trim();
  const title = job.title ?? "";
  const snippet = job.snippet ?? "";
  const blob = `${url} ${title} ${snippet}`;
  if (bulkVacancies.test(blob)) return false;
  if (directoryNoise.test(url)) return false;
  if (listicleTitle.test(title.trim())) return false;
  if (/naukrigulf\.com\/.+-jobs(?:-in-[^/]*)?\/?$/i.test(url) && !/jid-\d+/i.test(url)) return false;
  if (/-jobs-in-uae\/?$/i.test(url) && !/jid-\d+/i.test(url)) return false;
  if (foreignLocation.test(title)) return false;
  if (foreignLocation.test(blob) && !uaeMention.test(blob)) return false;
  if (!uaeMention.test(blob)) return false;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = hostOfUrl(url);
  const path = `${parsed.pathname}${parsed.search}`;
  if (/\/jobs\/title\/[^/?#]+\/?$/i.test(parsed.pathname) && !/-\d{3,}/.test(parsed.pathname)) return false;
  if (host.endsWith("linkedin.com")) {
    const allowed = host === "linkedin.com" || host === "ae.linkedin.com";
    return allowed && /\/jobs\/view\/\d+/.test(path);
  }
  if (host === "bayt.com") return /\/(?:en|ar)\/uae\/jobs\/.+-\d+\/?$/.test(parsed.pathname);
  if (host === "gulftalent.com") return /\/(?:uae\/jobs|jobs\/title)\/.+-\d{3,}/.test(parsed.pathname);
  if (host === "naukrigulf.com") return /jid-\d+/i.test(path);
  if (host.endsWith("indeed.com")) return host === "ae.indeed.com" && /\/viewjob/.test(path);
  if (host.endsWith("dubizzle.com")) return /^(uae|dubai|abudhabi|sharjah)\.dubizzle\.com$/.test(host) && /\/jobs\/.+-\d{3,}/.test(parsed.pathname);
  if (host === "glassdoor.com" || host === "glassdoor.ae") return /job-listing|\/partner\/jobListing/i.test(path);
  if (host === "dubaicareers.ae") return /\/(?:job|vacancy)\/|\d{4,}/.test(parsed.pathname);
  return false;
}

function toLiveJob(job: AggregatedJob): LiveJob {
  return {
    id: job.id,
    title: job.title,
    company: job.company,
    emirate: job.emirate,
    location: job.location,
    country: job.country,
    salary: job.salaryLabel,
    salaryMin: job.salary.min,
    salaryMax: job.salary.max,
    salaryCurrency: job.salary.currency,
    salaryPeriod: job.salary.period,
    workMode: job.workMode,
    url: job.applyUrl,
    applyUrl: job.applyUrl,
    source: job.source,
    sources: job.sources,
    snippet: job.snippet,
    requirements: job.snippet.slice(0, 220),
    postedAt: job.postedAt,
    jobType: job.jobType,
    visaSponsorship: job.visaSponsorship,
    score: null,
    why: "",
    missing: [],
  };
}

function parseSearchInput(raw: Record<string, unknown>) {
  return SearchInput.safeParse({
    role: raw.role ?? "",
    description: raw.description ?? "",
    emirate: raw.emirate ?? "United Arab Emirates",
    country: raw.country ?? "",
    recency: raw.recency ?? "",
    jobType: raw.jobType ?? "",
    salaryMin: raw.salaryMin == null || raw.salaryMin === "" ? null : Number(raw.salaryMin),
    source: raw.source ?? "",
    limit: raw.limit == null || raw.limit === "" ? 10 : Number(raw.limit),
  });
}

const searchJobsPost = post(SearchInput, async (data) =>
  searchLiveJobs(data.role, data.emirate, data.limit, data.description, data),
);

export async function searchJobsRoute(request: Request): Promise<Response> {
  if (request.method === "GET") {
    const params = new URL(request.url).searchParams;
    const parsed = parseSearchInput({
      role: params.get("role") ?? "",
      description: params.get("description") ?? "",
      emirate: params.get("emirate") ?? "United Arab Emirates",
      country: params.get("country") ?? "",
      recency: params.get("recency") ?? "",
      jobType: params.get("jobType") ?? "",
      salaryMin: params.get("salaryMin"),
      source: params.get("source") ?? "",
      limit: params.get("limit"),
    });
    if (!parsed.success) {
      return json({ error: "Provide a role to search.", code: "invalid" }, 400);
    }
    const result = await searchLiveJobs(
      parsed.data.role,
      parsed.data.emirate,
      parsed.data.limit,
      parsed.data.description,
      parsed.data,
    );
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: {
        "content-type": "application/json; charset=utf-8",
        "cache-control": result.jobs.length > 0 ? "public, s-maxage=900, stale-while-revalidate=1800" : "no-store",
      },
    });
  }
  return searchJobsPost(request);
}

const MatchInput = SearchInput.extend({
  summary: z.string().max(4000).default(""),
  skills: z.string().max(2000).default(""),
  headline: z.string().max(200).default(""),
  language: z.enum(["en", "ar"]).default("en"),
});

export const matchJobsRoute = post(MatchInput, async (data) => {
  const found = await searchLiveJobs(data.role, data.emirate, data.limit, data.description, data);
  if (!found.jobsConfigured || found.jobs.length === 0 || !platformStatus().aiConfigured) return found;
  try {
    const text = await grokJson(
      `You rank real Gulf job listings against a CV. Return ONLY JSON {"jobs":[{"url":string,"score":number,"why":string,"missing":string[]}]}. Use only the URLs provided. Scores are 0-100. Do not invent listings. Write why and missing in ${data.language === "ar" ? "Arabic" : "English"}.`,
      JSON.stringify({
        candidate: { headline: data.headline, summary: data.summary, skills: data.skills, role: data.role },
        jobs: found.jobs.map((job) => ({ url: job.url, title: job.title, snippet: job.snippet })),
      }),
      1400,
      0.2,
      { fast: true },
    );
    const cleaned = extractJsonText(text);
    const ranked = z
      .object({
        jobs: z.array(
          z.object({
            url: z.string(),
            score: z.number().min(0).max(100),
            why: z.string().default(""),
            missing: z.array(z.string()).default([]),
          }),
        ),
      })
      .parse(JSON.parse(cleaned));
    const byUrl = new Map(ranked.jobs.map((job) => [job.url, job]));
    return {
      ...found,
      jobs: found.jobs.map((job) => {
        const note = byUrl.get(job.url);
        return note
          ? { ...job, score: Math.round(note.score), why: note.why, missing: note.missing.slice(0, 6) }
          : job;
      }),
    };
  } catch {
    console.error("Job match ranking failed");
    return found;
  }
});

export async function searchLiveJobs(
  role: string,
  emirate: string,
  limit: number,
  description = "",
  filters: {
    country?: string;
    recency?: string;
    jobType?: string;
    salaryMin?: number | null;
    source?: string;
  } = {},
): Promise<JobSearchResponse> {
  const status = platformStatus();
  if (!jobsConfigured()) {
    return {
      firecrawlConfigured: status.firecrawlConfigured,
      jobsConfigured: false,
      mode: "setup",
      aiConfigured: status.aiConfigured,
      jobs: [],
      notice: "Live Gulf jobs are not available yet.",
    };
  }

  const query = normaliseSearchQuery({
    role,
    description,
    emirate,
    country: filters.country,
    recency: filters.recency,
    jobType: filters.jobType,
    salaryMin: filters.salaryMin ?? null,
    source: filters.source,
    limit,
  });
  const found = await aggregateJobs(query);
  const jobs = found.jobs.map(toLiveJob);
  return {
    firecrawlConfigured: status.firecrawlConfigured,
    jobsConfigured: true,
    mode: "live",
    aiConfigured: status.aiConfigured,
    jobs,
    cached: found.cached,
    notice:
      jobs.length > 0
        ? "Live Gulf roles from licensed job APIs."
        : found.sourcesFailed.length > 0 && found.sourcesFailed.length === found.sourcesTried.length
          ? "Live search is busy right now. Please try again in a moment."
          : "No matching roles were found just now. Try a broader job title.",
  };
}
