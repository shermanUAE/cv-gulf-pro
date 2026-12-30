import { inferPlace } from "./job-normalize.js";
import { stripTags } from "./job-posting.js";
import type { AggregatedJob, JobAdapter, JobSearchQuery } from "./job-types.js";

export const GULFCAREERS_UA =
  "CVGulfProBot/1.0 (+https://www.cvgulfpro.com; support@cvgulfpro.com)";
export const GULFCAREERS_SITEMAP_URL = "https://gulfcareers.com/job-sitemap.xml";
export const GULFCAREERS_PAGE_LIMIT = 5;
const SITEMAP_TTL_SECONDS = 6 * 60 * 60;
const SITEMAP_CACHE_KEY = "cvgulf:jobs:sitemap:gulfcareers";
const JOB_PATH = /^\/job\/([^/]+)\/([^/]+)-(\d+)\/?$/i;

type SitemapEntry = { url: string; lastmod: string };

const sitemapMemory = new Map<string, { expiresAt: number; xml: string }>();

const ROLE_SYNONYMS: Record<string, string[]> = {
  nurse: ["nurs"],
  engineer: ["engineer", "developer", "engineering"],
  developer: ["develop", "engineer", "programmer"],
  teacher: ["teach", "educator", "instructor", "faculty", "tutor"],
  accountant: ["account"],
  manager: ["manager", "management", "head", "lead"],
  driver: ["driver", "chauffeur", "rider"],
  sales: ["sales", "business development"],
};

const PLACE_HINTS: { match: RegExp; location: string }[] = [
  { match: /dubai|al-quoz|jebel-ali|jlt|difc|marina|deira|bur-dubai/i, location: "Dubai" },
  { match: /abu-?dhabi|shabiya|al-ain/i, location: "Abu Dhabi" },
  { match: /sharjah/i, location: "Sharjah" },
  { match: /ajman/i, location: "Ajman" },
  { match: /ras-al-khaimah|rak\b/i, location: "Ras Al Khaimah" },
  { match: /fujairah/i, location: "Fujairah" },
  { match: /umm-al-quwain/i, location: "Umm Al Quwain" },
  { match: /riyadh|jeddah|dammam|jubayl|saudi/i, location: "Saudi Arabia" },
  { match: /qatar|doha/i, location: "Qatar" },
  { match: /kuwait/i, location: "Kuwait" },
  { match: /bahrain|manama/i, location: "Bahrain" },
  { match: /oman|muscat/i, location: "Oman" },
  { match: /^(uae|united-arab-emirates)$/i, location: "United Arab Emirates" },
];

export function gulfCareersEnabled() {
  const raw = process.env.JOBS_GULFCAREERS_ENABLED?.trim().toLowerCase();
  if (!raw) return true;
  return !["0", "false", "off", "no"].includes(raw);
}

export function resetGulfCareersSitemapCacheForTests() {
  sitemapMemory.clear();
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

function asString(value: unknown) {
  return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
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

function gulfHeaders(accept: string) {
  return {
    "User-Agent": GULFCAREERS_UA,
    Accept: accept,
    "Accept-Language": "en-US,en;q=0.9",
  };
}

function isLoginUrl(url: string) {
  try {
    const path = new URL(url).pathname.toLowerCase();
    return /\/(login|signin|sign-in|account|register)(\/|$)/.test(path);
  } catch {
    return false;
  }
}

export function parseSitemapEntries(xml: string): SitemapEntry[] {
  if (!/<urlset[\s>]/i.test(xml) && !/<sitemapindex[\s>]/i.test(xml)) {
    throw new Error("malformed");
  }
  const entries: SitemapEntry[] = [];
  const blocks = xml.split(/<url[\s>]/i).slice(1);
  for (const block of blocks) {
    const url = block.match(/<loc>\s*([^<]+)\s*<\/loc>/i)?.[1]?.trim() ?? "";
    if (!url) continue;
    const lastmod = block.match(/<lastmod>\s*([^<]+)\s*<\/lastmod>/i)?.[1]?.trim() ?? "";
    entries.push({ url, lastmod });
  }
  return entries;
}

export function isGulfCareersJobUrl(url: string) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    return host === "gulfcareers.com" && JOB_PATH.test(parsed.pathname);
  } catch {
    return false;
  }
}

export function placeFromGulfCareersUrl(url: string) {
  try {
    const slug = new URL(url).pathname.match(JOB_PATH)?.[1] ?? "";
    const hint = PLACE_HINTS.find((item) => item.match.test(slug));
    return hint?.location ?? slug.replace(/-/g, " ");
  } catch {
    return "";
  }
}

function keywordTokens(phrase: string) {
  const stop = new Set(["jobs", "job", "uae", "dubai", "the", "and", "for", "with", "senior", "junior", "in", "of", "a"]);
  return phrase
    .toLowerCase()
    .replace(/[^a-z0-9+#\u0600-\u06ff ]+/g, " ")
    .split(/\s+/)
    .filter((token) => token.length >= 3 && !stop.has(token));
}

export function slugMatchesKeywords(url: string, keywords: string) {
  const tokens = keywordTokens(keywords);
  if (tokens.length === 0) return true;
  let slug = "";
  try {
    slug = (new URL(url).pathname.match(JOB_PATH)?.[2] ?? "").toLowerCase().replace(/-/g, " ");
  } catch {
    return false;
  }
  return tokens.some((token) => {
    const options = ROLE_SYNONYMS[token] ?? [token, token.replace(/(ers|er|ing|s)$/i, "")];
    return options.some((option) => option.length >= 3 && slug.includes(option));
  });
}

export function urlMatchesQueryLocation(url: string, query: JobSearchQuery) {
  const place = placeFromGulfCareersUrl(url);
  const inferred = inferPlace(place, query.country);
  if (inferred.country && inferred.country !== query.country) return false;
  if (query.country === "UAE" && query.emirate && !/united arab emirates|^uae$/i.test(query.emirate)) {
    const wanted = query.emirate.toLowerCase();
    const blob = `${place} ${url}`.toLowerCase();
    if (blob.includes(wanted)) return true;
    if (/united arab emirates|\buae\b/.test(blob) && !/(abu dhabi|sharjah|ajman|ras al khaimah|fujairah|umm al quwain|dubai)/.test(blob)) {
      return true;
    }
    return false;
  }
  return true;
}

export function filterGulfCareersSitemap(entries: SitemapEntry[], query: JobSearchQuery, limit = GULFCAREERS_PAGE_LIMIT) {
  return entries
    .filter((entry) => isGulfCareersJobUrl(entry.url))
    .filter((entry) => slugMatchesKeywords(entry.url, query.keywords))
    .filter((entry) => urlMatchesQueryLocation(entry.url, query))
    .sort((left, right) => (right.lastmod || "").localeCompare(left.lastmod || ""))
    .slice(0, limit)
    .map((entry) => entry.url);
}

function jsonLdNodes(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap((item) => jsonLdNodes(item));
  const record = asRecord(value);
  if (!record) return [];
  const graph = record["@graph"];
  if (Array.isArray(graph)) return [record, ...graph.flatMap((item) => jsonLdNodes(item))];
  return [record];
}

function isJobPosting(node: Record<string, unknown>) {
  const type = node["@type"];
  if (typeof type === "string") return type.toLowerCase() === "jobposting";
  return Array.isArray(type) && type.some((item) => String(item).toLowerCase() === "jobposting");
}

export function extractJobPostingJsonLd(html: string): Record<string, unknown> | null {
  const scripts = [...html.matchAll(/<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)];
  for (const match of scripts) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      const posting = jsonLdNodes(parsed).find(isJobPosting);
      if (posting) return posting;
    } catch {
      // Ignore broken JSON-LD blocks and keep scanning.
    }
  }
  return null;
}

export function isExpiredPosting(validThrough: string | null | undefined, now = Date.now()) {
  if (!validThrough) return false;
  const expires = Date.parse(validThrough);
  return Number.isFinite(expires) && expires < now;
}

function locationFromPosting(posting: Record<string, unknown>, fallback: string) {
  const jobLocation = posting.jobLocation;
  const places = Array.isArray(jobLocation) ? jobLocation : jobLocation ? [jobLocation] : [];
  for (const place of places) {
    const record = asRecord(place);
    const address = asRecord(record?.address) ?? record;
    if (!address) continue;
    const locality = asString(address.addressLocality);
    const region = asString(address.addressRegion);
    const country = asString(address.addressCountry);
    const joined = [locality, region, country].filter(Boolean).join(", ");
    if (joined) return joined;
  }
  return fallback;
}

function salaryFromPosting(posting: Record<string, unknown>) {
  const base = asRecord(posting.baseSalary);
  if (!base) return { salaryMin: null as number | null, salaryMax: null as number | null, currency: null as string | null, period: null as string | null };
  const currency = asString(base.currency) || null;
  const value = asRecord(base.value);
  const min = typeof value?.minValue === "number" ? value.minValue : typeof value?.value === "number" ? value.value : null;
  const max = typeof value?.maxValue === "number" ? value.maxValue : min;
  const unit = asString(value?.unitText).toLowerCase();
  const period = unit.includes("hour")
    ? "hour"
    : unit.includes("day")
      ? "day"
      : unit.includes("week")
        ? "week"
        : unit.includes("year")
          ? "year"
          : unit.includes("month")
            ? "month"
            : null;
  return { salaryMin: min, salaryMax: max, currency, period };
}

export function mapGulfCareersPosting(
  posting: Record<string, unknown>,
  pageUrl: string,
  query: JobSearchQuery,
  mapJob: (partial: {
    title: string;
    company: string;
    location: string;
    applyUrl: string;
    source: string;
    snippet: string;
    salaryMin?: number | null;
    salaryMax?: number | null;
    currency?: string | null;
    period?: string | null;
    postedAt?: string | null;
    jobType?: string;
    countryHint: JobSearchQuery["country"];
  }) => AggregatedJob | null,
): AggregatedJob | null {
  if (isExpiredPosting(asString(posting.validThrough) || null)) return null;
  const title = asString(posting.title);
  const org = asRecord(posting.hiringOrganization);
  const company = asString(org?.name) || asString(posting.hiringOrganization);
  const applyUrl = asString(posting.url) || pageUrl;
  if (isLoginUrl(applyUrl)) return null;
  const location = locationFromPosting(posting, placeFromGulfCareersUrl(pageUrl));
  const salary = salaryFromPosting(posting);
  const snippet = stripTags(asString(posting.description)).slice(0, 280);
  return mapJob({
    title,
    company,
    location,
    applyUrl,
    source: "Gulf Careers",
    snippet,
    salaryMin: salary.salaryMin,
    salaryMax: salary.salaryMax,
    currency: salary.currency,
    period: salary.period,
    postedAt: asString(posting.datePosted) || null,
    jobType: asString(posting.employmentType),
    countryHint: query.country,
  });
}

async function readSitemapXml(signal: AbortSignal) {
  const cachedMem = sitemapMemory.get(SITEMAP_CACHE_KEY);
  if (cachedMem && cachedMem.expiresAt > Date.now()) return cachedMem.xml;
  const cachedRedis = await redisCommand(["GET", SITEMAP_CACHE_KEY]);
  if (typeof cachedRedis === "string" && cachedRedis.includes("<urlset")) {
    sitemapMemory.set(SITEMAP_CACHE_KEY, { expiresAt: Date.now() + SITEMAP_TTL_SECONDS * 1000, xml: cachedRedis });
    return cachedRedis;
  }
  const response = await fetch(GULFCAREERS_SITEMAP_URL, {
    headers: gulfHeaders("application/xml,text/xml;q=0.9,*/*;q=0.8"),
    signal,
    redirect: "follow",
  });
  if (isLoginUrl(response.url)) throw new Error("login_required");
  if (!response.ok) throw new Error(`gulfcareers_${response.status}`);
  const xml = await response.text();
  parseSitemapEntries(xml);
  sitemapMemory.set(SITEMAP_CACHE_KEY, { expiresAt: Date.now() + SITEMAP_TTL_SECONDS * 1000, xml });
  await redisCommand(["SET", SITEMAP_CACHE_KEY, xml, "EX", SITEMAP_TTL_SECONDS]);
  return xml;
}

async function fetchJobHtml(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    headers: gulfHeaders("text/html,application/xhtml+xml;q=0.9,*/*;q=0.8"),
    signal,
    redirect: "follow",
  });
  if (isLoginUrl(response.url)) return "";
  if (!response.ok) return "";
  return response.text();
}

export function createGulfCareersAdapter(
  mapJob: (partial: {
    title: string;
    company: string;
    location: string;
    applyUrl: string;
    source: string;
    snippet: string;
    salaryMin?: number | null;
    salaryMax?: number | null;
    currency?: string | null;
    period?: string | null;
    postedAt?: string | null;
    jobType?: string;
    countryHint: JobSearchQuery["country"];
  }) => AggregatedJob | null,
): JobAdapter {
  return {
    id: "gulfcareers",
    label: "Gulf Careers",
    configured: () => gulfCareersEnabled(),
    async search(query, signal) {
      const xml = await readSitemapXml(signal);
      const urls = filterGulfCareersSitemap(parseSitemapEntries(xml), query, GULFCAREERS_PAGE_LIMIT);
      const pages = await Promise.all(
        urls.map(async (url) => {
          try {
            const html = await fetchJobHtml(url, signal);
            if (!html) return null;
            const posting = extractJobPostingJsonLd(html);
            if (!posting) return null;
            return mapGulfCareersPosting(posting, url, query, mapJob);
          } catch (error) {
            if (signal.aborted) throw error;
            return null;
          }
        }),
      );
      return pages.filter((job): job is AggregatedJob => Boolean(job));
    },
  };
}
