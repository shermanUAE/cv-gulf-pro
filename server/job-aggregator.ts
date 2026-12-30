import { configuredAdapters, jobsConfigured, sourceTimeoutMs } from "./job-adapters.js";
import { applyJobFilters } from "./job-filters.js";
import { collapse, dedupeJobs, parseCountry } from "./job-normalize.js";
import type { AggregatedJob, JobSearchQuery, RecencyFilter, JobTypeFilter } from "./job-types.js";

export type AggregatorResult = {
  jobs: AggregatedJob[];
  cached: boolean;
  sourcesTried: string[];
  sourcesFailed: string[];
};

const memoryCache = new Map<string, { expiresAt: number; value: AggregatedJob[] }>();
const inFlight = new Map<string, Promise<AggregatorResult>>();
const MAX_MEMORY_ENTRIES = 500;

export function jobsCacheTtlSeconds() {
  const raw = Number(process.env.JOBS_CACHE_TTL_SECONDS ?? 3 * 60 * 60);
  return Number.isFinite(raw) && raw >= 60 ? Math.floor(raw) : 3 * 60 * 60;
}

export function resetJobCacheForTests() {
  memoryCache.clear();
  inFlight.clear();
}

export function normaliseSearchQuery(input: {
  role: string;
  description?: string;
  emirate?: string;
  country?: string;
  recency?: string;
  jobType?: string;
  salaryMin?: number | null;
  source?: string;
  limit?: number;
}): JobSearchQuery {
  const sourceText = (input.description?.trim() || input.role).replace(/\s+/g, " ").trim();
  const keywords = (sourceText.split(/[.\n]/)[0] ?? sourceText).replace(/"/g, "").slice(0, 120);
  const country = parseCountry(input.country || input.emirate, "UAE");
  const emirate = (input.emirate ?? "").trim();
  const recency = (["24h", "3d", "7d", "30d"] as RecencyFilter[]).includes(input.recency as RecencyFilter)
    ? (input.recency as RecencyFilter)
    : "";
  const jobType = (["full-time", "part-time", "contract", "internship", "temporary", "remote"] as JobTypeFilter[]).includes(
    input.jobType as JobTypeFilter,
  )
    ? (input.jobType as JobTypeFilter)
    : "";
  return {
    keywords,
    country,
    emirate: country === "UAE" ? emirate : "",
    recency,
    jobType,
    salaryMin: typeof input.salaryMin === "number" && Number.isFinite(input.salaryMin) ? input.salaryMin : null,
    source: (input.source ?? "").trim(),
    limit: Math.min(40, Math.max(1, input.limit ?? 10)),
  };
}

export function cacheKeyFor(query: JobSearchQuery) {
  return [
    "cvgulf:jobs:v4",
    collapse(query.keywords).slice(0, 100),
    query.country,
    collapse(query.emirate) || "any",
    query.recency || "any",
    query.jobType || "any",
    query.salaryMin ?? "any",
    collapse(query.source) || "any",
    query.limit,
  ].join(":");
}

async function redisCommand(command: (string | number)[]) {
  const url = process.env.UPSTASH_REDIS_REST_URL?.replace(/\/$/, "");
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return null;
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { result?: unknown };
    return payload.result ?? null;
  } catch {
    return null;
  }
}

function getMemory(key: string) {
  const entry = memoryCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    memoryCache.delete(key);
    return null;
  }
  memoryCache.delete(key);
  memoryCache.set(key, entry);
  return entry.value;
}

function setMemory(key: string, value: AggregatedJob[]) {
  if (memoryCache.size >= MAX_MEMORY_ENTRIES) {
    const oldest = memoryCache.keys().next().value;
    if (oldest) memoryCache.delete(oldest);
  }
  memoryCache.set(key, { expiresAt: Date.now() + jobsCacheTtlSeconds() * 1000, value });
}

async function runAdapter(adapter: ReturnType<typeof configuredAdapters>[number], query: JobSearchQuery) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), sourceTimeoutMs());
  try {
    return await adapter.search(query, controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

export async function aggregateJobs(query: JobSearchQuery): Promise<AggregatorResult> {
  if (!jobsConfigured()) {
    return { jobs: [], cached: false, sourcesTried: [], sourcesFailed: [] };
  }
  const key = cacheKeyFor(query);
  const memHit = getMemory(key);
  if (memHit) return { jobs: memHit, cached: true, sourcesTried: [], sourcesFailed: [] };

  const rawCached = await redisCommand(["GET", key]);
  if (typeof rawCached === "string" && rawCached) {
    try {
      const parsed = JSON.parse(rawCached) as AggregatedJob[];
      if (Array.isArray(parsed) && parsed.length > 0) {
        setMemory(key, parsed);
        return { jobs: parsed, cached: true, sourcesTried: [], sourcesFailed: [] };
      }
    } catch {
      // Ignore corrupt cache entries.
    }
  }

  const existing = inFlight.get(key);
  if (existing) return existing;

  const task = (async (): Promise<AggregatorResult> => {
    const adapters = configuredAdapters();
    const settled = await Promise.allSettled(adapters.map((adapter) => runAdapter(adapter, query)));
    const collected: AggregatedJob[] = [];
    const sourcesFailed: string[] = [];
    settled.forEach((result, index) => {
      const adapter = adapters[index]!;
      if (result.status === "fulfilled") collected.push(...result.value);
      else sourcesFailed.push(adapter.id);
    });
    const jobs = applyJobFilters(dedupeJobs(collected), query).slice(0, query.limit);
    if (jobs.length > 0) {
      setMemory(key, jobs);
      await redisCommand(["SET", key, JSON.stringify(jobs), "EX", jobsCacheTtlSeconds()]);
    }
    return {
      jobs,
      cached: false,
      sourcesTried: adapters.map((adapter) => adapter.id),
      sourcesFailed,
    };
  })();

  inFlight.set(key, task);
  try {
    return await task;
  } finally {
    inFlight.delete(key);
  }
}
