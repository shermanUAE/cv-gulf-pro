import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { jsearchAdapter, joobleAdapter } from "../server/job-adapters";
import { aggregateJobs, cacheKeyFor, normaliseSearchQuery, resetJobCacheForTests } from "../server/job-aggregator";
import { applyJobFilters } from "../server/job-filters";
import { dedupeJobs, detectVisaSponsorship, inferPlace, parseSalary } from "../server/job-normalize";
import type { AggregatedJob, JobSearchQuery } from "../server/job-types";

const query: JobSearchQuery = {
  keywords: "teacher",
  country: "UAE",
  emirate: "Dubai",
  recency: "",
  jobType: "",
  salaryMin: null,
  source: "",
  limit: 10,
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function hangUntilAbort(_input: RequestInfo | URL, init?: RequestInit) {
  return new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    if (!signal) return;
    if (signal.aborted) {
      reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      return;
    }
    signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
  });
}

const joobleSuccess = {
  totalCount: 1,
  jobs: [
    {
      id: 11,
      title: "English Teacher",
      location: "Dubai, UAE",
      snippet: "Visa sponsorship available for the right candidate.",
      salary: "12000 - 15000 AED / month",
      source: "Bayt",
      type: "Full-time",
      link: "https://ae.jooble.org/jdp/11",
      company: "Gulf School",
      updated: "2026-12-28T10:00:00.000Z",
    },
  ],
};

const jsearchSuccess = {
  status: "OK",
  data: [
    {
      job_id: "abc",
      job_title: "Math Teacher",
      employer_name: "Desert Academy",
      job_city: "Dubai",
      job_country: "AE",
      job_description: "Full-time classroom role.",
      job_apply_link: "https://www.indeed.com/viewjob?jk=abc",
      job_publisher: "Indeed",
      job_employment_type: "FULLTIME",
      job_min_salary: 10000,
      job_max_salary: 14000,
      job_salary_currency: "AED",
      job_salary_period: "MONTH",
      job_posted_at_datetime_utc: "2026-12-29T08:00:00.000Z",
    },
  ],
};

describe("job adapters", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.JOOBLE_API_KEY = "jooble-test-key";
    process.env.RAPIDAPI_KEY = "rapid-test-key";
    process.env.JOBS_SOURCE_TIMEOUT_MS = "250";
    resetJobCacheForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.JOOBLE_API_KEY;
    delete process.env.RAPIDAPI_KEY;
    delete process.env.JOBS_SOURCE_TIMEOUT_MS;
    vi.unstubAllGlobals();
    resetJobCacheForTests();
  });

  it("maps a successful Jooble response", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse(joobleSuccess)) as typeof fetch;
    const jobs = await joobleAdapter.search(query, AbortSignal.timeout(1000));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.title).toBe("English Teacher");
    expect(jobs[0]?.company).toBe("Gulf School");
    expect(jobs[0]?.emirate).toBe("Dubai");
    expect(jobs[0]?.country).toBe("UAE");
    expect(jobs[0]?.salary.min).toBe(12000);
    expect(jobs[0]?.visaSponsorship).toBe(true);
    expect(jobs[0]?.applyUrl).toContain("jooble.org");
  });

  it("times out a hanging Jooble request", async () => {
    globalThis.fetch = vi.fn(hangUntilAbort) as typeof fetch;
    await expect(joobleAdapter.search(query, AbortSignal.timeout(50))).rejects.toThrow();
  });

  it("rejects a malformed Jooble payload", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ unexpected: true })) as typeof fetch;
    await expect(joobleAdapter.search(query, AbortSignal.timeout(1000))).rejects.toThrow(/malformed/);
  });

  it("maps a successful JSearch response", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse(jsearchSuccess)) as typeof fetch;
    const jobs = await jsearchAdapter.search(query, AbortSignal.timeout(1000));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe("Indeed");
    expect(jobs[0]?.jobType).toBe("full-time");
    expect(jobs[0]?.salary.currency).toBe("AED");
    expect(jobs[0]?.applyUrl).toContain("indeed.com");
  });

  it("times out a hanging JSearch request", async () => {
    globalThis.fetch = vi.fn(hangUntilAbort) as typeof fetch;
    await expect(jsearchAdapter.search(query, AbortSignal.timeout(50))).rejects.toThrow();
  });

  it("rejects a malformed JSearch payload", async () => {
    globalThis.fetch = vi.fn(async () => new Response("not-json", { status: 200 })) as typeof fetch;
    await expect(jsearchAdapter.search(query, AbortSignal.timeout(1000))).rejects.toThrow(/malformed/);
  });
});

describe("normalisation, dedupe, filters, and cache", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.JOOBLE_API_KEY = "jooble-test-key";
    process.env.RAPIDAPI_KEY = "rapid-test-key";
    resetJobCacheForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.JOOBLE_API_KEY;
    delete process.env.RAPIDAPI_KEY;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    resetJobCacheForTests();
  });

  it("normalises salary, place, and visa text", () => {
    expect(parseSalary("12,000 - 15,000 AED / month")).toMatchObject({ min: 12000, max: 15000, currency: "AED", period: "month" });
    expect(inferPlace("Dubai, United Arab Emirates", "UAE")).toEqual({ emirate: "Dubai", country: "UAE" });
    expect(detectVisaSponsorship("Candidates must have own visa")).toBe(false);
    expect(detectVisaSponsorship("No details given")).toBe("unknown");
  });

  it("dedupes by title, company, and location while keeping the richer record", () => {
    const thin: AggregatedJob = {
      id: "a",
      title: "English Teacher",
      company: "Gulf School",
      location: "Dubai",
      emirate: "Dubai",
      country: "UAE",
      salary: { min: null, max: null, currency: null, period: null },
      salaryLabel: "",
      postedAt: null,
      jobType: "",
      source: "Jooble",
      sources: ["Jooble"],
      applyUrl: "https://ae.jooble.org/jdp/11",
      visaSponsorship: "unknown",
      snippet: "Teacher",
      workMode: "",
    };
    const rich: AggregatedJob = {
      ...thin,
      id: "b",
      salary: { min: 12000, max: 15000, currency: "AED", period: "month" },
      salaryLabel: "AED 12,000 – 15,000 / month",
      postedAt: "2026-12-28T10:00:00.000Z",
      jobType: "full-time",
      source: "Indeed",
      sources: ["Indeed"],
      applyUrl: "https://ae.indeed.com/viewjob?jk=11",
      visaSponsorship: true,
      snippet: "Visa sponsorship available for a classroom teacher in Dubai.",
    };
    const merged = dedupeJobs([thin, rich]);
    expect(merged).toHaveLength(1);
    expect(merged[0]?.source).toBe("Indeed");
    expect(merged[0]?.sources.sort()).toEqual(["Indeed", "Jooble"]);
    expect(merged[0]?.salary.min).toBe(12000);
  });

  it("filters by country, emirate, salary, recency, type, and source", () => {
    const jobs: AggregatedJob[] = [
      {
        id: "1",
        title: "English Teacher",
        company: "Gulf School",
        location: "Dubai",
        emirate: "Dubai",
        country: "UAE",
        salary: { min: 12000, max: 15000, currency: "AED", period: "month" },
        salaryLabel: "AED 12,000",
        postedAt: new Date().toISOString(),
        jobType: "full-time",
        source: "Indeed",
        sources: ["Indeed"],
        applyUrl: "https://example.com/1",
        visaSponsorship: "unknown",
        snippet: "",
        workMode: "",
      },
      {
        id: "2",
        title: "Nurse",
        company: "Clinic",
        location: "Riyadh",
        emirate: "Riyadh",
        country: "KSA",
        salary: { min: 8000, max: 9000, currency: "SAR", period: "month" },
        salaryLabel: "SAR 8,000",
        postedAt: "2020-01-01T00:00:00.000Z",
        jobType: "part-time",
        source: "Jooble",
        sources: ["Jooble"],
        applyUrl: "https://example.com/2",
        visaSponsorship: "unknown",
        snippet: "",
        workMode: "",
      },
    ];
    expect(applyJobFilters(jobs, { ...query, country: "UAE", emirate: "Dubai" }).map((job) => job.id)).toEqual(["1"]);
    expect(applyJobFilters(jobs, { ...query, country: "UAE", emirate: "Dubai", salaryMin: 20000 })).toHaveLength(0);
    expect(applyJobFilters(jobs, { ...query, country: "UAE", emirate: "", recency: "24h" }).map((job) => job.id)).toEqual(["1"]);
    expect(applyJobFilters(jobs, { ...query, country: "KSA", emirate: "", jobType: "part-time", source: "Jooble" }).map((job) => job.id)).toEqual(["2"]);
  });

  it("returns a cache miss then a cache hit for the same query", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("jooble.org")) return jsonResponse(joobleSuccess);
      if (url.includes("jsearch.p.rapidapi.com")) return jsonResponse(jsearchSuccess);
      return jsonResponse({});
    });
    globalThis.fetch = fetchMock as typeof fetch;
    const first = await aggregateJobs(query);
    expect(first.cached).toBe(false);
    expect(first.jobs.length).toBeGreaterThan(0);
    const callsAfterMiss = fetchMock.mock.calls.length;
    const second = await aggregateJobs(query);
    expect(second.cached).toBe(true);
    expect(second.jobs).toHaveLength(first.jobs.length);
    expect(fetchMock.mock.calls.length).toBe(callsAfterMiss);
  });

  it("reads a Redis cache hit before calling adapters", async () => {
    process.env.UPSTASH_REDIS_REST_URL = "https://redis.example";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";
    const cachedJob = {
      id: "cached",
      title: "Cached Teacher",
      company: "Gulf School",
      location: "Dubai",
      emirate: "Dubai",
      country: "UAE",
      salary: { min: 1, max: 2, currency: "AED", period: "month" },
      salaryLabel: "AED 1",
      postedAt: null,
      jobType: "full-time",
      source: "Jooble",
      sources: ["Jooble"],
      applyUrl: "https://ae.jooble.org/jdp/cached",
      visaSponsorship: "unknown",
      snippet: "",
      workMode: "",
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("redis.example")) {
        const command = JSON.parse(String(init?.body ?? "[]")) as string[];
        if (command[0] === "GET") return jsonResponse({ result: JSON.stringify([cachedJob]) });
        return jsonResponse({ result: "OK" });
      }
      throw new Error("adapter should not run on redis hit");
    });
    globalThis.fetch = fetchMock as typeof fetch;
    resetJobCacheForTests();
    const result = await aggregateJobs(query);
    expect(result.cached).toBe(true);
    expect(result.jobs[0]?.title).toBe("Cached Teacher");
    expect(cacheKeyFor(normaliseSearchQuery({ role: "teacher", emirate: "Dubai", country: "UAE", limit: 10 }))).toContain("cvgulf:jobs:v4");
  });
});
