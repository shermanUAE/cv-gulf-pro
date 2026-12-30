import { configuredAdapters, skippedAdapters, sourceTimeoutMs } from "./job-adapters.js";
import { resetGulfCareersSitemapCacheForTests } from "./job-gulfcareers.js";
import { applyJobFilters } from "./job-filters.js";
import { collapse, dedupeJobs, parseCountry } from "./job-normalize.js";
import type { AggregatedJob, JobAdapter, JobSearchQuery, RecencyFilter, JobTypeFilter } from "./job-types.js";

export type SourceStatus = "ok" | "error" | "skipped" | "cached" | "capped";

export type SourceSummary = {
  id: string;
  label: string;
  count: number;
  status: SourceStatus;
  latencyMs: number;
  error?: string;
};

export type AggregatorResult = {
  jobs: AggregatedJob[];
  cached: boolean;
  sourcesTried: string[];
  sourcesFailed: string[];
  sources: SourceSummary[];
};

const memoryCache = new Map<string, { expiresAt: number; value: AggregatedJob[] }>();
const inFlight = new Map<string, Promise<ProviderLoad>>();
const dailyCaps = new Map<string, number>();
const MAX_MEMORY_ENTRIES = 500;

type ProviderLoad = { jobs: AggregatedJob[]; summary: SourceSummary };

const PAID_PROVIDER_CAPS: Record<string, { env: string; fallback: number }> = {
  jsearch: { env: "JSEARCH_DAILY_CAP", fallback: 6 },
  jooble: { env: "JOOBLE_DAILY_CAP", fallback: 90 },
};

export function paidProviderDailyCap(provider: string) {
  const spec = PAID_PROVIDER_CAPS[provider];
  if (!spec) return null;
  const raw = Number(process.env[spec.env] ?? spec.fallback);
  return Number.isFinite(raw) && raw >= 0 ? Math.floor(raw) : spec.fallback;
}

function utcDayKey(now = new Date()) {
  return now.toISOString().slice(0, 10);
}

async function consumePaidProviderCall(provider: string): Promise<boolean> {
  const cap = paidProviderDailyCap(provider);
  if (cap == null) return true;
  if (cap === 0) return false;
  const key = `cvgulf:jobs:cap:${provider}:${utcDayKey()}`;
  const redisCount = await redisCommand(["INCR", key]);
  if (typeof redisCount === "number") {
    if (redisCount === 1) await redisCommand(["EXPIRE", key, 2 * 24 * 60 * 60]);
    return redisCount <= cap;
  }
  const next = (dailyCaps.get(key) ?? 0) + 1;
  dailyCaps.set(key, next);
  return next <= cap;
}

export function jobsCacheTtlSeconds() {
  const raw = Number(process.env.JOBS_CACHE_TTL_SECONDS ?? 3 * 60 * 60);
  return Number.isFinite(raw) && raw >= 60 ? Math.floor(raw) : 3 * 60 * 60;
}

export function resetJobCacheForTests() {
  memoryCache.clear();
  inFlight.clear();
  dailyCaps.clear();
  resetGulfCareersSitemapCacheForTests();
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

export function normalisedQueryKey(query: JobSearchQuery) {
  const filters = [
    `country=${query.country.toLowerCase()}`,
    `emirate=${collapse(query.emirate) || "any"}`,
    `phrase=${collapse(query.keywords).slice(0, 100)}`,
  ].sort();
  return filters.join("|");
}

export function providerCacheKey(provider: string, query: JobSearchQuery) {
  return `cvgulf:jobs:v5:${provider}:${normalisedQueryKey(query)}`;
}

export function cacheKeyFor(query: JobSearchQuery) {
  return providerCacheKey("all", query);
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

function logSource(summary: SourceSummary, phrase: string) {
  console.info(
    JSON.stringify({
      event: "job_search_source",
      source: summary.id,
      count: summary.count,
      latencyMs: summary.latencyMs,
      status: summary.status,
      error: summary.error ?? null,
      phrase: phrase.slice(0, 120),
    }),
  );
}

async function readProviderCache(key: string): Promise<AggregatedJob[] | null> {
  const memHit = getMemory(key);
  if (memHit) return memHit;
  const rawCached = await redisCommand(["GET", key]);
  if (typeof rawCached === "string" && rawCached) {
    try {
      const parsed = JSON.parse(rawCached) as AggregatedJob[];
      if (Array.isArray(parsed)) {
        setMemory(key, parsed);
        return parsed;
      }
    } catch {
      // Ignore corrupt cache entries.
    }
  }
  return null;
}

async function writeProviderCache(key: string, jobs: AggregatedJob[]) {
  setMemory(key, jobs);
  await redisCommand(["SET", key, JSON.stringify(jobs), "EX", jobsCacheTtlSeconds()]);
}

async function runAdapter(adapter: JobAdapter, query: JobSearchQuery) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), sourceTimeoutMs());
  try {
    return await adapter.search(query, controller.signal);
  } finally {
    clearTimeout(timer);
  }
}

async function loadProvider(adapter: JobAdapter, query: JobSearchQuery): Promise<ProviderLoad> {
  const started = Date.now();
  const key = providerCacheKey(adapter.id, query);
  const cached = await readProviderCache(key);
  if (cached) {
    const summary: SourceSummary = {
      id: adapter.id,
      label: adapter.label,
      count: cached.length,
      status: "cached",
      latencyMs: Date.now() - started,
    };
    logSource(summary, query.keywords);
    return { jobs: cached, summary };
  }

  const existing = inFlight.get(key);
  if (existing) {
    try {
      const shared = await existing;
      const summary: SourceSummary = {
        ...shared.summary,
        status: shared.summary.status === "ok" ? "cached" : shared.summary.status,
        latencyMs: Date.now() - started,
      };
      logSource(summary, query.keywords);
      return { jobs: shared.jobs, summary };
    } catch (error) {
      const message = error instanceof Error ? error.message : "error";
      const summary: SourceSummary = {
        id: adapter.id,
        label: adapter.label,
        count: 0,
        status: "error",
        latencyMs: Date.now() - started,
        error: message.slice(0, 80),
      };
      logSource(summary, query.keywords);
      return { jobs: [], summary };
    }
  }

  const task = (async (): Promise<ProviderLoad> => {
    try {
      if (paidProviderDailyCap(adapter.id) != null) {
        const allowed = await consumePaidProviderCall(adapter.id);
        if (!allowed) {
          const summary: SourceSummary = {
            id: adapter.id,
            label: adapter.label,
            count: 0,
            status: "capped",
            latencyMs: Date.now() - started,
            error: "daily_cap",
          };
          return { jobs: [], summary };
        }
      }
      const jobs = await runAdapter(adapter, query);
      await writeProviderCache(key, jobs);
      return {
        jobs,
        summary: {
          id: adapter.id,
          label: adapter.label,
          count: jobs.length,
          status: "ok",
          latencyMs: Date.now() - started,
        },
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : "error";
      return {
        jobs: [],
        summary: {
          id: adapter.id,
          label: adapter.label,
          count: 0,
          status: "error",
          latencyMs: Date.now() - started,
          error: message.slice(0, 80),
        },
      };
    }
  })();
  inFlight.set(key, task);
  try {
    const loaded = await task;
    logSource(loaded.summary, query.keywords);
    return loaded;
  } finally {
    inFlight.delete(key);
  }
}

export async function aggregateJobs(query: JobSearchQuery): Promise<AggregatorResult> {
  const adapters = configuredAdapters();
  const skipped = skippedAdapters().map((adapter) => {
    const summary: SourceSummary = {
      id: adapter.id,
      label: adapter.label,
      count: 0,
      status: "skipped",
      latencyMs: 0,
    };
    logSource(summary, query.keywords);
    return summary;
  });

  const settled = await Promise.allSettled(adapters.map((adapter) => loadProvider(adapter, query)));
  const loaded = settled.map((result, index) => {
    if (result.status === "fulfilled") return result.value;
    const adapter = adapters[index]!;
    const summary: SourceSummary = {
      id: adapter.id,
      label: adapter.label,
      count: 0,
      status: "error",
      latencyMs: 0,
      error: result.reason instanceof Error ? result.reason.message.slice(0, 80) : "error",
    };
    logSource(summary, query.keywords);
    return { jobs: [], summary };
  });
  const collected = loaded.flatMap((item) => item.jobs);
  const sources = [...loaded.map((item) => item.summary), ...skipped];
  const jobs = applyJobFilters(dedupeJobs(collected), query).slice(0, query.limit);
  const sourcesFailed = sources.filter((item) => item.status === "error").map((item) => item.id);
  return {
    jobs,
    cached: loaded.length > 0 && loaded.every((item) => item.summary.status === "cached"),
    sourcesTried: adapters.map((adapter) => adapter.id),
    sourcesFailed,
    sources,
  };
}
