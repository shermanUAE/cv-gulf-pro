import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { firecrawlAdapter, gulfCareersAdapter, jsearchAdapter, joobleAdapter, linkedInAdapter, parseLinkedInCards } from "../server/job-adapters";
import {
  extractJobPostingJsonLd,
  filterGulfCareersSitemap,
  parseSitemapEntries,
} from "../server/job-gulfcareers";
import { aggregateJobs, normaliseSearchQuery, providerCacheKey, resetJobCacheForTests } from "../server/job-aggregator";
import { resetJobsGetRateLimitForTests, searchJobsRoute, searchLiveJobs } from "../server/jobs";
import { resetRateLimitMemoryForTests } from "../server/ratelimit";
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

const emptyGulfCareersSitemap = `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>`;

function xmlResponse(body: string, status = 200) {
  return new Response(body, { status, headers: { "content-type": "text/xml" } });
}

function gulfCareersFallback(url: string) {
  if (url.includes("gulfcareers.com/job-sitemap.xml")) return xmlResponse(emptyGulfCareersSitemap);
  if (url.includes("gulfcareers.com")) return new Response("", { status: 404 });
  return null;
}

const gulfCareersSitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url><loc>https://gulfcareers.com/jobs/teacher-in-dubai</loc><lastmod>2026-12-30</lastmod></url>
  <url><loc>https://gulfcareers.com/job/dubai/english-teacher-2001</loc><lastmod>2026-12-29</lastmod></url>
  <url><loc>https://gulfcareers.com/job/riyadh/english-teacher-2002</loc><lastmod>2026-12-28</lastmod></url>
  <url><loc>https://gulfcareers.com/job/dubai/staff-nurse-2003</loc><lastmod>2026-12-27</lastmod></url>
  <url><loc>https://gulfcareers.com/job/dubai/math-teacher-2004</loc><lastmod>2026-12-20</lastmod></url>
  <url><loc>https://gulfcareers.com/job/dubai/expired-teacher-2005</loc><lastmod>2026-12-26</lastmod></url>
</urlset>`;

function jobPostingHtml(posting: Record<string, unknown>) {
  return `<!doctype html><html><head><script type="application/ld+json">${JSON.stringify(posting)}</script></head><body></body></html>`;
}

const teacherPosting = {
  "@context": "https://schema.org/",
  "@type": "JobPosting",
  title: "English Teacher",
  description: "<p>Visa sponsorship available for a classroom teacher in Dubai.</p>",
  datePosted: "2026-12-28",
  validThrough: "2027-03-01T00:00:00+00:00",
  employmentType: "FULL_TIME",
  hiringOrganization: { "@type": "Organization", name: "Gulf School" },
  jobLocation: { "@type": "Place", address: { "@type": "PostalAddress", addressLocality: "Dubai", addressCountry: "AE" } },
  url: "https://gulfcareers.com/job/dubai/english-teacher-2001",
  baseSalary: { "@type": "MonetaryAmount", currency: "AED", value: { "@type": "QuantitativeValue", unitText: "MONTH", value: 12000 } },
};

const expiredTeacherPosting = {
  ...teacherPosting,
  title: "Expired Teacher",
  url: "https://gulfcareers.com/job/dubai/expired-teacher-2005",
  validThrough: "2020-01-01T00:00:00+00:00",
};

const mathTeacherPosting = {
  ...teacherPosting,
  title: "Math Teacher",
  url: "https://gulfcareers.com/job/dubai/math-teacher-2004",
  hiringOrganization: { "@type": "Organization", name: "Desert Academy" },
};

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

  it("maps a successful LinkedIn guest response", async () => {
    const html = `
      <div data-entity-urn="urn:li:jobPosting:391122">
        <h3 class="base-search-card__title">English Teacher</h3>
        <h4 class="base-search-card__subtitle">Gulf School</h4>
        <span class="job-search-card__location">Dubai, United Arab Emirates</span>
        <time datetime="2026-12-28"></time>
      </div>`;
    globalThis.fetch = vi.fn(async () => new Response(html, { status: 200 })) as typeof fetch;
    const jobs = await linkedInAdapter.search(query, AbortSignal.timeout(1000));
    expect(jobs).toHaveLength(1);
    expect(jobs[0]?.source).toBe("LinkedIn");
    expect(jobs[0]?.applyUrl).toContain("/jobs/view/391122");
    expect(parseLinkedInCards(html)[0]?.company).toBe("Gulf School");
  });

  it("times out a hanging LinkedIn guest request", async () => {
    globalThis.fetch = vi.fn(hangUntilAbort) as typeof fetch;
    await expect(linkedInAdapter.search(query, AbortSignal.timeout(50))).rejects.toThrow();
  });

  it("rejects a malformed LinkedIn guest response", async () => {
    globalThis.fetch = vi.fn(async () => new Response("{not-html", { status: 200 })) as typeof fetch;
    await expect(linkedInAdapter.search(query, AbortSignal.timeout(1000))).rejects.toThrow(/malformed/);
  });

  it("maps a successful Firecrawl response and badges the original board", async () => {
    process.env.FIRECRAWL_API_KEY = "firecrawl-test-key";
    globalThis.fetch = vi.fn(async () =>
      jsonResponse({
        data: {
          web: [
            {
              url: "https://www.linkedin.com/jobs/view/391122",
              title: "English Teacher at Gulf School — Dubai, United Arab Emirates | LinkedIn Jobs",
              description: "Dubai, United Arab Emirates",
            },
          ],
        },
      }),
    ) as typeof fetch;
    const jobs = await firecrawlAdapter.search(query, AbortSignal.timeout(1000));
    expect(jobs.length).toBeGreaterThan(0);
    expect(jobs[0]?.source).toBe("LinkedIn");
    expect(jobs[0]?.applyUrl).toContain("linkedin.com/jobs/view/391122");
  });

  it("times out a hanging Firecrawl request", async () => {
    process.env.FIRECRAWL_API_KEY = "firecrawl-test-key";
    globalThis.fetch = vi.fn(hangUntilAbort) as typeof fetch;
    await expect(firecrawlAdapter.search(query, AbortSignal.timeout(50))).rejects.toThrow();
  });

  it("rejects a malformed Firecrawl payload", async () => {
    process.env.FIRECRAWL_API_KEY = "firecrawl-test-key";
    globalThis.fetch = vi.fn(async () => jsonResponse({ unexpected: true })) as typeof fetch;
    await expect(firecrawlAdapter.search(query, AbortSignal.timeout(1000))).rejects.toThrow(/malformed/);
  });
});

describe("normalisation, dedupe, filters, and cache", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.JOOBLE_API_KEY = "jooble-test-key";
    process.env.RAPIDAPI_KEY = "rapid-test-key";
    delete process.env.FIRECRAWL_API_KEY;
    resetJobCacheForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.JOOBLE_API_KEY;
    delete process.env.RAPIDAPI_KEY;
    delete process.env.FIRECRAWL_API_KEY;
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
      if (url.includes("linkedin.com/jobs-guest")) return new Response("", { status: 200 });
      if (url.includes("jooble.org")) return jsonResponse(joobleSuccess);
      if (url.includes("jsearch.p.rapidapi.com")) return jsonResponse(jsearchSuccess);
      return gulfCareersFallback(url) ?? jsonResponse({});
    });
    globalThis.fetch = fetchMock as typeof fetch;
    const first = await aggregateJobs(query);
    expect(first.cached).toBe(false);
    expect(first.jobs.length).toBeGreaterThan(0);
    const callsAfterMiss = fetchMock.mock.calls.filter((call) => !String(call[0]).includes("redis")).length;
    const second = await aggregateJobs({ ...query, recency: "7d", jobType: "full-time", source: "Indeed" });
    expect(second.cached).toBe(true);
    expect(fetchMock.mock.calls.filter((call) => String(call[0]).includes("jsearch.p.rapidapi.com")).length).toBe(1);
    expect(callsAfterMiss).toBeGreaterThan(0);
  });

  it("normalises cache keys so equivalent queries share a provider cache", () => {
    const left = providerCacheKey("jsearch", normaliseSearchQuery({ role: "  Teacher   Dubai ", country: "uae", emirate: "Dubai", recency: "7d", limit: 10 }));
    const right = providerCacheKey("jsearch", normaliseSearchQuery({ role: "teacher dubai", country: "UAE", emirate: "dubai", jobType: "full-time", limit: 20 }));
    expect(left).toBe(right);
    expect(left).toContain("cvgulf:jobs:v5:jsearch:");
    expect(left).toContain("phrase=teacher dubai");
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
  });

  it("keeps LinkedIn and Firecrawl results when only the Firecrawl key is set", async () => {
    delete process.env.JOOBLE_API_KEY;
    delete process.env.RAPIDAPI_KEY;
    process.env.FIRECRAWL_API_KEY = "firecrawl-test-key";
    const html = `
      <div data-entity-urn="urn:li:jobPosting:111">
        <h3 class="base-search-card__title">English Teacher</h3>
        <h4 class="base-search-card__subtitle">Gulf School</h4>
        <span class="job-search-card__location">Dubai, United Arab Emirates</span>
      </div>`;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("linkedin.com/jobs-guest")) return new Response(html, { status: 200 });
      if (url.includes("api.firecrawl.dev")) {
        return jsonResponse({
          data: [{ url: "https://ae.indeed.com/viewjob?jk=abc123", title: "Math Teacher", description: "Dubai, UAE" }],
        });
      }
      return gulfCareersFallback(url) ?? jsonResponse({});
    }) as typeof fetch;
    const result = await searchLiveJobs("teacher", "Dubai", 10, "", { country: "UAE" });
    expect(result.mode).toBe("live");
    expect(result.jobs.some((job) => job.sources.includes("LinkedIn") || job.source === "LinkedIn")).toBe(true);
    expect(result.jobs.some((job) => job.applyUrl.includes("indeed.com"))).toBe(true);
    expect(result.sources?.some((item) => item.id === "linkedin" && item.status === "ok")).toBe(true);
    expect(result.sources?.some((item) => item.id === "firecrawl" && item.status === "ok")).toBe(true);
    expect(result.sources?.some((item) => item.id === "jsearch" && item.status === "skipped")).toBe(true);
  });

  it("keeps other sources when one adapter fails or times out", async () => {
    process.env.JOBS_SOURCE_TIMEOUT_MS = "80";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("jsearch.p.rapidapi.com")) return hangUntilAbort(input, init);
      if (url.includes("jooble.org")) return jsonResponse({ unexpected: true });
      if (url.includes("linkedin.com/jobs-guest")) {
        return new Response(
          `<div data-entity-urn="urn:li:jobPosting:222"><h3 class="base-search-card__title">Science Teacher</h3><h4 class="base-search-card__subtitle">Marina School</h4><span class="job-search-card__location">Dubai, UAE</span></div>`,
          { status: 200 },
        );
      }
      return gulfCareersFallback(url) ?? jsonResponse({});
    }) as typeof fetch;
    const result = await aggregateJobs(query);
    expect(result.jobs.some((job) => job.title === "Science Teacher")).toBe(true);
    expect(result.sourcesFailed).toEqual(expect.arrayContaining(["jooble", "jsearch"]));
    delete process.env.JOBS_SOURCE_TIMEOUT_MS;
  });

  it("returns the other providers' jobs to both concurrent callers when one provider fails", async () => {
    let releaseJooble: (() => void) | undefined;
    const joobleGate = new Promise<void>((resolve) => {
      releaseJooble = resolve;
    });
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("jooble.org")) {
        await joobleGate;
        return jsonResponse({ unexpected: true });
      }
      if (url.includes("jsearch.p.rapidapi.com")) return jsonResponse(jsearchSuccess);
      if (url.includes("linkedin.com/jobs-guest")) {
        return new Response(
          `<div data-entity-urn="urn:li:jobPosting:333"><h3 class="base-search-card__title">History Teacher</h3><h4 class="base-search-card__subtitle">Gulf School</h4><span class="job-search-card__location">Dubai, UAE</span></div>`,
          { status: 200 },
        );
      }
      return gulfCareersFallback(url) ?? jsonResponse({});
    }) as typeof fetch;
    const first = searchJobsRoute(
      new Request("http://local/api/jobs/search", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
        body: JSON.stringify({ role: "teacher", emirate: "Dubai", country: "UAE", limit: 10 }),
      }),
    );
    const second = searchJobsRoute(
      new Request("http://local/api/jobs/search", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.11" },
        body: JSON.stringify({ role: "teacher", emirate: "Dubai", country: "UAE", limit: 10 }),
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 20));
    releaseJooble?.();
    const [a, b] = await Promise.all([first, second]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const bodyA = (await a.json()) as { jobs: { title: string }[] };
    const bodyB = (await b.json()) as { jobs: { title: string }[] };
    expect(bodyA.jobs.some((job) => job.title === "History Teacher" || job.title === "Math Teacher")).toBe(true);
    expect(bodyB.jobs.some((job) => job.title === "History Teacher" || job.title === "Math Teacher")).toBe(true);
  });

  it("rate-limits GET /api/jobs/search for one fixed x-forwarded-for", async () => {
    resetRateLimitMemoryForTests();
    resetJobCacheForTests();
    resetJobsGetRateLimitForTests();
    process.env.JOBS_GET_RATE_LIMIT = "3";
    process.env.JOBS_GET_RATE_WINDOW_SECONDS = "600";
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => gulfCareersFallback(String(input)) ?? new Response("", { status: 200 })) as typeof fetch;
    const statuses: number[] = [];
    for (let i = 0; i < 4; i += 1) {
      const response = await searchJobsRoute(
        new Request("http://local/api/jobs/search?role=teacher&emirate=Dubai", {
          headers: { "x-forwarded-for": "203.0.113.77" },
        }),
      );
      statuses.push(response.status);
    }
    expect(statuses).toEqual([200, 200, 200, 429]);
    delete process.env.JOBS_GET_RATE_LIMIT;
    delete process.env.JOBS_GET_RATE_WINDOW_SECONDS;
  });

  it("caps paid providers and still returns free-source jobs", async () => {
    process.env.JSEARCH_DAILY_CAP = "0";
    process.env.JOOBLE_DAILY_CAP = "0";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("jsearch.p.rapidapi.com") || url.includes("jooble.org")) {
        throw new Error("paid provider should be capped");
      }
      if (url.includes("linkedin.com/jobs-guest")) {
        return new Response(
          `<div data-entity-urn="urn:li:jobPosting:444"><h3 class="base-search-card__title">Art Teacher</h3><h4 class="base-search-card__subtitle">Studio School</h4><span class="job-search-card__location">Dubai, UAE</span></div>`,
          { status: 200 },
        );
      }
      return gulfCareersFallback(url) ?? jsonResponse({});
    }) as typeof fetch;
    const result = await aggregateJobs(query);
    expect(result.jobs.some((job) => job.title === "Art Teacher")).toBe(true);
    expect(result.sources.some((item) => item.id === "jsearch" && item.status === "capped")).toBe(true);
    expect(result.sources.some((item) => item.id === "jooble" && item.status === "capped")).toBe(true);
    delete process.env.JSEARCH_DAILY_CAP;
    delete process.env.JOOBLE_DAILY_CAP;
  });
});

describe("Gulf Careers adapter", () => {
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.JOOBLE_API_KEY = "jooble-test-key";
    process.env.RAPIDAPI_KEY = "rapid-test-key";
    process.env.JOBS_SOURCE_TIMEOUT_MS = "250";
    delete process.env.JOBS_GULFCAREERS_ENABLED;
    resetJobCacheForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.JOOBLE_API_KEY;
    delete process.env.RAPIDAPI_KEY;
    delete process.env.JOBS_SOURCE_TIMEOUT_MS;
    delete process.env.JOBS_GULFCAREERS_ENABLED;
    resetJobCacheForTests();
  });

  it("parses sitemap XML and JobPosting JSON-LD", () => {
    const entries = parseSitemapEntries(gulfCareersSitemap);
    expect(entries.some((entry) => entry.url.includes("english-teacher-2001"))).toBe(true);
    const posting = extractJobPostingJsonLd(jobPostingHtml(teacherPosting));
    expect(posting?.title).toBe("English Teacher");
    expect(posting?.validThrough).toBe("2027-03-01T00:00:00+00:00");
  });

  it("filters sitemap URLs by keyword and location", () => {
    const urls = filterGulfCareersSitemap(parseSitemapEntries(gulfCareersSitemap), query);
    expect(urls).toEqual([
      "https://gulfcareers.com/job/dubai/english-teacher-2001",
      "https://gulfcareers.com/job/dubai/expired-teacher-2005",
      "https://gulfcareers.com/job/dubai/math-teacher-2004",
    ]);
    expect(urls.some((url) => url.includes("riyadh") || url.includes("staff-nurse") || url.includes("/jobs/"))).toBe(false);
  });

  it("maps a Gulf Careers JobPosting and skips expired listings", async () => {
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("job-sitemap.xml")) return xmlResponse(gulfCareersSitemap);
      if (url.includes("english-teacher-2001")) return new Response(jobPostingHtml(teacherPosting), { status: 200 });
      if (url.includes("expired-teacher-2005")) return new Response(jobPostingHtml(expiredTeacherPosting), { status: 200 });
      if (url.includes("math-teacher-2004")) return new Response(jobPostingHtml(mathTeacherPosting), { status: 200 });
      return new Response("", { status: 404 });
    }) as typeof fetch;
    const jobs = await gulfCareersAdapter.search(query, AbortSignal.timeout(1000));
    expect(jobs.map((job) => job.title).sort()).toEqual(["English Teacher", "Math Teacher"]);
    expect(jobs[0]?.source).toBe("Gulf Careers");
    expect(jobs.find((job) => job.title === "English Teacher")?.company).toBe("Gulf School");
    expect(jobs.find((job) => job.title === "English Teacher")?.emirate).toBe("Dubai");
    expect(jobs.find((job) => job.title === "English Teacher")?.salary.min).toBe(12000);
    expect(jobs.find((job) => job.title === "English Teacher")?.visaSponsorship).toBe(true);
    expect(jobs.find((job) => job.title === "English Teacher")?.applyUrl).toContain("gulfcareers.com/job/dubai/english-teacher-2001");
    expect(jobs.some((job) => job.title === "Expired Teacher")).toBe(false);
  });

  it("times out a hanging Gulf Careers request", async () => {
    globalThis.fetch = vi.fn(hangUntilAbort) as typeof fetch;
    await expect(gulfCareersAdapter.search(query, AbortSignal.timeout(50))).rejects.toThrow();
  });

  it("rejects a malformed Gulf Careers sitemap", async () => {
    globalThis.fetch = vi.fn(async () => jsonResponse({ unexpected: true })) as typeof fetch;
    await expect(gulfCareersAdapter.search(query, AbortSignal.timeout(1000))).rejects.toThrow(/malformed/);
  });

  it("keeps other sources when Gulf Careers fails or times out", async () => {
    process.env.JOBS_SOURCE_TIMEOUT_MS = "80";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("gulfcareers.com")) return hangUntilAbort(input, init);
      if (url.includes("jooble.org")) return jsonResponse(joobleSuccess);
      if (url.includes("jsearch.p.rapidapi.com")) return jsonResponse(jsearchSuccess);
      if (url.includes("linkedin.com/jobs-guest")) {
        return new Response(
          `<div data-entity-urn="urn:li:jobPosting:555"><h3 class="base-search-card__title">Science Teacher</h3><h4 class="base-search-card__subtitle">Marina School</h4><span class="job-search-card__location">Dubai, UAE</span></div>`,
          { status: 200 },
        );
      }
      return jsonResponse({});
    }) as typeof fetch;
    const result = await aggregateJobs(query);
    expect(result.jobs.some((job) => job.title === "Science Teacher" || job.title === "English Teacher")).toBe(true);
    expect(result.sourcesFailed).toEqual(expect.arrayContaining(["gulfcareers"]));
    delete process.env.JOBS_SOURCE_TIMEOUT_MS;
  });

  it("dedupes a Jooble listing that repeats a Gulf Careers or Edarabia role", async () => {
    const joobleDup = {
      totalCount: 2,
      jobs: [
        {
          id: 21,
          title: "English Teacher",
          location: "Dubai, UAE",
          snippet: "Classroom role.",
          salary: "12000 AED / month",
          source: "Jooble",
          type: "Full-time",
          link: "https://ae.jooble.org/jdp/21",
          company: "Gulf School",
          updated: "2026-12-28T10:00:00.000Z",
        },
        {
          id: 22,
          title: "Arabic Teacher",
          location: "Dubai, UAE",
          snippet: "Edarabia classroom role.",
          salary: "",
          source: "edarabia.com",
          type: "Full-time",
          link: "https://www.edarabia.com/job/arabic-teacher-dubai",
          company: "Gulf School",
          updated: "2026-12-28T10:00:00.000Z",
        },
      ],
    };
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("job-sitemap.xml")) return xmlResponse(gulfCareersSitemap);
      if (url.includes("english-teacher-2001")) return new Response(jobPostingHtml(teacherPosting), { status: 200 });
      if (url.includes("expired-teacher-2005")) return new Response(jobPostingHtml(expiredTeacherPosting), { status: 200 });
      if (url.includes("math-teacher-2004")) return new Response(jobPostingHtml(mathTeacherPosting), { status: 200 });
      if (url.includes("gulfcareers.com")) return new Response("", { status: 404 });
      if (url.includes("jooble.org")) return jsonResponse(joobleDup);
      if (url.includes("jsearch.p.rapidapi.com")) return jsonResponse({ status: "OK", data: [] });
      if (url.includes("linkedin.com/jobs-guest")) return new Response("", { status: 200 });
      return jsonResponse({});
    }) as typeof fetch;
    const result = await aggregateJobs(query);
    const english = result.jobs.filter((job) => job.title === "English Teacher" && job.company === "Gulf School");
    expect(english).toHaveLength(1);
    expect(english[0]?.sources.slice().sort()).toEqual(["Gulf Careers", "Jooble"]);
    expect(result.jobs.some((job) => job.source === "Edarabia" || job.sources.includes("Edarabia"))).toBe(true);
    expect(result.sources.some((item) => item.id === "edarabia")).toBe(false);
  });

  it("skips Gulf Careers when JOBS_GULFCAREERS_ENABLED is false", async () => {
    process.env.JOBS_GULFCAREERS_ENABLED = "false";
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("gulfcareers.com")) throw new Error("gulf careers should be disabled");
      if (url.includes("linkedin.com/jobs-guest")) return new Response("", { status: 200 });
      if (url.includes("jooble.org")) return jsonResponse(joobleSuccess);
      if (url.includes("jsearch.p.rapidapi.com")) return jsonResponse(jsearchSuccess);
      return jsonResponse({});
    }) as typeof fetch;
    const result = await aggregateJobs(query);
    expect(result.sources.some((item) => item.id === "gulfcareers" && item.status === "skipped")).toBe(true);
    expect(result.jobs.length).toBeGreaterThan(0);
  });
});
