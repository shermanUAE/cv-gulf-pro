import { z } from "zod";
import { grokJson, extractJsonText } from "./grok.js";
import { json, post, rateLimit } from "./http.js";
import { readCurrentUser } from "./auth.js";
import { createHash } from "node:crypto";
import { AiError } from "../src/lib/ai-schemas.js";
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
  limit: z.number().int().min(1).max(50).default(10),
  page: z.number().int().min(1).max(100).default(1),
  offset: z.number().int().min(0).max(500).optional(),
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
  sources?: { id: string; label: string; count: number; status: string; latencyMs: number; error?: string }[];
  total?: number;
  page?: number;
  limit?: number;
  hasMore?: boolean;
};

export { isIndividualUaePosting } from "./job-posting.js";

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
    page: raw.page == null || raw.page === "" ? 1 : Number(raw.page),
    offset: raw.offset == null || raw.offset === "" ? undefined : Number(raw.offset),
  });
}

const searchJobsPost = post(SearchInput, async (data) =>
  searchLiveJobs(data.role, data.emirate, data.limit, data.description, data),
);

const jobSearchHits = new Map<string, number>();

export function jobsGetRateLimit() {
  const raw = Number(process.env.JOBS_GET_RATE_LIMIT ?? 60);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 60;
}

export function jobsGetRateWindowSeconds() {
  const raw = Number(process.env.JOBS_GET_RATE_WINDOW_SECONDS ?? 600);
  return Number.isFinite(raw) && raw >= 1 ? Math.floor(raw) : 600;
}

export function resetJobsGetRateLimitForTests() {
  jobSearchHits.clear();
}

function jobSearchClientIp(request: Request) {
  return (
    request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    request.headers.get("x-real-ip") ||
    "local"
  );
}

function stableRateKey(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 32);
}

async function incrementJobSearchCounter(key: string) {
  const url = process.env.UPSTASH_REDIS_REST_URL?.replace(/\/$/, "");
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) {
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(["INCR", key]),
      signal: AbortSignal.timeout(2500),
    });
    if (!response.ok) throw new AiError(503, "guard_failed", "Our service is temporarily unavailable. Please try again in a moment.");
    const payload = (await response.json()) as { result?: unknown };
    const count = Number(payload.result ?? 0);
    if (count === 1) {
      await fetch(url, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify(["EXPIRE", key, jobsGetRateWindowSeconds() + 10]),
        signal: AbortSignal.timeout(2500),
      });
    }
    return count;
  }
  const next = (jobSearchHits.get(key) ?? 0) + 1;
  jobSearchHits.set(key, next);
  return next;
}

async function limitJobSearch(request: Request) {
  await rateLimit(request);
  const limit = jobsGetRateLimit();
  const windowSeconds = jobsGetRateWindowSeconds();
  const bucket = Math.floor(Date.now() / (windowSeconds * 1000));
  const ip = jobSearchClientIp(request);
  const ipCount = await incrementJobSearchCounter(`cvgulf:jobs:rl:ip:${stableRateKey(ip)}:${bucket}`);
  if (ipCount > limit) throw new AiError(429, "rate_limit", "Too many requests. Please wait a few minutes and try again.");
  const user = await readCurrentUser(request);
  if (user) {
    const userCount = await incrementJobSearchCounter(`cvgulf:jobs:rl:user:${stableRateKey(user.id)}:${bucket}`);
    if (userCount > limit) throw new AiError(429, "rate_limit", "Too many requests. Please wait a few minutes and try again.");
  }
}

export async function searchJobsRoute(request: Request): Promise<Response> {
  if (request.method === "GET") {
    try {
      await limitJobSearch(request);
    } catch (error) {
      if (error instanceof AiError) return json({ error: error.message, code: error.code }, error.status);
      throw error;
    }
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
      page: params.get("page"),
      offset: params.get("offset"),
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
        "cache-control": "no-store",
      },
    });
  }
  try {
    const user = await readCurrentUser(request);
    if (user) {
      const bucket = Math.floor(Date.now() / (jobsGetRateWindowSeconds() * 1000));
      const userCount = await incrementJobSearchCounter(`cvgulf:jobs:rl:user:${stableRateKey(user.id)}:${bucket}`);
      if (userCount > jobsGetRateLimit()) return json({ error: "Too many requests. Please wait a few minutes and try again.", code: "rate_limit" }, 429);
    }
  } catch (error) {
    if (error instanceof AiError) return json({ error: error.message, code: error.code }, error.status);
    throw error;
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
    page?: number;
    offset?: number;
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
    page: filters.page,
    offset: filters.offset,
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
    total: found.total,
    page: found.page,
    limit: found.limit,
    hasMore: found.hasMore,
    notice:
      jobs.length > 0
        ? "Live Gulf roles from available job sources."
        : found.sourcesFailed.length > 0 && found.sourcesFailed.length === found.sourcesTried.length
          ? "Live search is busy right now. Please try again in a moment."
          : "No matching roles were found just now. Try a broader job title.",
    sources: found.sources,
  };
}
