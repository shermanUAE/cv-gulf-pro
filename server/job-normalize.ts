import {
  COUNTRY_META,
  GULF_COUNTRIES,
  UAE_EMIRATES,
  type AggregatedJob,
  type GulfCountry,
  type JobSalary,
  type SalaryPeriod,
  type VisaSponsorship,
} from "./job-types.js";

const CITY_ALIASES: { match: RegExp; city: string; country: GulfCountry }[] = [
  { match: /\bdubai\b|دبي/i, city: "Dubai", country: "UAE" },
  { match: /\babu dhabi\b|أبوظبي|ابوظبي/i, city: "Abu Dhabi", country: "UAE" },
  { match: /\bsharjah\b|الشارقة/i, city: "Sharjah", country: "UAE" },
  { match: /\bajman\b|عجمان/i, city: "Ajman", country: "UAE" },
  { match: /\bras al[- ]khaimah\b|رأس الخيمة/i, city: "Ras Al Khaimah", country: "UAE" },
  { match: /\bfujairah\b|الفجيرة/i, city: "Fujairah", country: "UAE" },
  { match: /\bumm al[- ]quwain\b|أم القيوين/i, city: "Umm Al Quwain", country: "UAE" },
  { match: /\bal ain\b|العين/i, city: "Abu Dhabi", country: "UAE" },
  { match: /\briyadh\b|الرياض/i, city: "Riyadh", country: "KSA" },
  { match: /\bjeddah\b|جدة/i, city: "Jeddah", country: "KSA" },
  { match: /\bdammam\b|الدمام/i, city: "Dammam", country: "KSA" },
  { match: /\bdoha\b|الدوحة/i, city: "Doha", country: "Qatar" },
  { match: /\bkuwait(?: city)?\b|الكويت/i, city: "Kuwait City", country: "Kuwait" },
  { match: /\bmanama\b|المنامة/i, city: "Manama", country: "Bahrain" },
  { match: /\bmuscat\b|مسقط/i, city: "Muscat", country: "Oman" },
];

export function collapse(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, " ").trim();
}

export function parseCountry(value: string | undefined, fallback: GulfCountry = "UAE"): GulfCountry {
  const raw = (value ?? "").trim();
  if (!raw) return fallback;
  const upper = raw.toUpperCase();
  if ((GULF_COUNTRIES as readonly string[]).includes(upper) || (GULF_COUNTRIES as readonly string[]).includes(raw)) {
    return (GULF_COUNTRIES.find((item) => item.toLowerCase() === raw.toLowerCase()) ?? fallback) as GulfCountry;
  }
  if (/united arab emirates|^uae$|^ae$/i.test(raw)) return "UAE";
  if (/saudi|^ksa$|^sa$/i.test(raw)) return "KSA";
  if (/qatar|^qa$/i.test(raw)) return "Qatar";
  if (/kuwait|^kw$/i.test(raw)) return "Kuwait";
  if (/bahrain|^bh$/i.test(raw)) return "Bahrain";
  if (/oman|^om$/i.test(raw)) return "Oman";
  const city = CITY_ALIASES.find((item) => item.match.test(raw));
  return city?.country ?? fallback;
}

export function inferPlace(location: string, fallbackCountry: GulfCountry): { emirate: string; country: GulfCountry | "" } {
  const blob = location.trim();
  const city = CITY_ALIASES.find((item) => item.match.test(blob));
  if (city) return { emirate: city.city, country: city.country };
  for (const country of GULF_COUNTRIES) {
    if (COUNTRY_META[country].names.some((name) => blob.toLowerCase().includes(name))) {
      return { emirate: country === "UAE" ? "United Arab Emirates" : country, country };
    }
  }
  if (!blob) return { emirate: fallbackCountry === "UAE" ? "United Arab Emirates" : fallbackCountry, country: fallbackCountry };
  return { emirate: blob, country: fallbackCountry };
}

export function parseSalary(raw: string | number | null | undefined, fallbackCurrency?: string | null): JobSalary {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return { min: raw, max: raw, currency: fallbackCurrency ?? null, period: null };
  }
  const text = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!text) return { min: null, max: null, currency: fallbackCurrency ?? null, period: null };
  const currency =
    text.match(/\b(AED|SAR|QAR|KWD|BHD|OMR|USD|EUR|GBP|DHS)\b/i)?.[1]?.toUpperCase().replace("DHS", "AED") ??
    fallbackCurrency ??
    null;
  const period = parsePeriod(text);
  const numbers = [...text.matchAll(/(\d[\d,]*(?:\.\d+)?)([kK])?/g)].map((match) => {
    const base = Number(match[1]!.replace(/,/g, ""));
    return match[2] ? base * 1000 : base;
  }).filter((value) => Number.isFinite(value) && value > 0);
  if (numbers.length === 0) return { min: null, max: null, currency, period };
  const min = Math.min(...numbers);
  const max = Math.max(...numbers);
  return { min, max, currency, period };
}

function parsePeriod(text: string): SalaryPeriod | null {
  if (/\b(hour|hourly|hr)\b/i.test(text)) return "hour";
  if (/\b(day|daily)\b/i.test(text)) return "day";
  if (/\b(week|weekly)\b/i.test(text)) return "week";
  if (/\b(month|monthly|mo)\b/i.test(text)) return "month";
  if (/\b(year|yearly|annual|annum|yr)\b/i.test(text)) return "year";
  return null;
}

export function formatSalary(salary: JobSalary): string {
  if (salary.min == null && salary.max == null) return "";
  const currency = salary.currency ? `${salary.currency} ` : "";
  const period = salary.period ? ` / ${salary.period}` : "";
  if (salary.min != null && salary.max != null && salary.min !== salary.max) {
    return `${currency}${Math.round(salary.min).toLocaleString("en-US")} – ${Math.round(salary.max).toLocaleString("en-US")}${period}`;
  }
  const value = salary.min ?? salary.max ?? 0;
  return `${currency}${Math.round(value).toLocaleString("en-US")}${period}`;
}

export function detectVisaSponsorship(text: string): VisaSponsorship {
  const blob = text.toLowerCase();
  if (
    /\b(no visa|visa not (?:provided|sponsored)|without visa|must (?:already )?have (?:a |own )?visa|own visa required)\b/i.test(blob)
  ) {
    return false;
  }
  if (
    /\b(visa sponsorship|sponsored visa|company visa|employment visa provided|we sponsor|sponsorship available|visa provided)\b/i.test(
      blob,
    )
  ) {
    return true;
  }
  return "unknown";
}

export function normaliseJobType(value: string | null | undefined): string {
  const raw = (value ?? "").toLowerCase();
  if (!raw) return "";
  if (/intern/.test(raw)) return "internship";
  if (/part/.test(raw)) return "part-time";
  if (/contract|freelance/.test(raw)) return "contract";
  if (/temp/.test(raw)) return "temporary";
  if (/remote|work from home/.test(raw)) return "remote";
  if (/full/.test(raw)) return "full-time";
  return raw.replace(/_/g, "-");
}

export function sourceLabel(value: string): string {
  const raw = value.trim();
  if (!raw) return "Job board";
  const host = raw.replace(/^www\./, "").toLowerCase();
  if (host.includes("linkedin")) return "LinkedIn";
  if (host.includes("indeed")) return "Indeed";
  if (host.includes("bayt")) return "Bayt";
  if (host.includes("gulftalent")) return "GulfTalent";
  if (host.includes("naukrigulf") || host.includes("naukri")) return "NaukriGulf";
  if (host.includes("dubizzle")) return "Dubizzle";
  if (host.includes("glassdoor")) return "Glassdoor";
  if (host.includes("jooble")) return "Jooble";
  if (host.includes("google")) return "Google for Jobs";
  if (host.includes("gulfcareers") || host === "gulf careers") return "Gulf Careers";
  if (host.includes("edarabia")) return "Edarabia";
  if (host.includes("ziprecruiter")) return "ZipRecruiter";
  if (host === "web" || host.includes("firecrawl")) return "Web";
  return raw.replace(/\.(com|ae|org).*$/i, "").replace(/^\w/, (letter) => letter.toUpperCase());
}

export function jobId(source: string, applyUrl: string, title: string, company: string) {
  const basis = `${source}|${applyUrl}|${title}|${company}`.toLowerCase();
  let hash = 0;
  for (let i = 0; i < basis.length; i += 1) hash = (hash * 31 + basis.charCodeAt(i)) >>> 0;
  return `${collapse(source).slice(0, 12) || "job"}-${hash.toString(16)}`;
}

export function richness(job: AggregatedJob): number {
  let score = 0;
  if (job.company) score += 2;
  if (job.salary.min != null || job.salary.max != null) score += 3;
  if (job.postedAt) score += 2;
  if (job.jobType) score += 1;
  if (job.visaSponsorship !== "unknown") score += 2;
  if (job.snippet.length > 40) score += 1;
  if (job.emirate && !/united arab emirates|^uae$/i.test(job.emirate)) score += 1;
  if (job.applyUrl) score += 1;
  return score;
}

export function dedupeKey(job: Pick<AggregatedJob, "title" | "company" | "location" | "emirate">) {
  return [collapse(job.title), collapse(job.company), collapse(job.emirate || job.location)].join("|");
}

export function dedupeJobs(jobs: AggregatedJob[]): AggregatedJob[] {
  const groups = new Map<string, AggregatedJob>();
  for (const job of jobs) {
    const key = dedupeKey(job);
    const existing = groups.get(key);
    if (!existing) {
      groups.set(key, { ...job, sources: uniqueSources(job.sources.length ? job.sources : [job.source]) });
      continue;
    }
    const richer = richness(job) > richness(existing) ? job : existing;
    const other = richer === job ? existing : job;
    groups.set(key, {
      ...richer,
      sources: uniqueSources([...existing.sources, ...job.sources, existing.source, job.source]),
      salary: richer.salary.min != null || richer.salary.max != null ? richer.salary : other.salary,
      salaryLabel: richer.salaryLabel || other.salaryLabel,
      postedAt: richer.postedAt || other.postedAt,
      visaSponsorship: richer.visaSponsorship !== "unknown" ? richer.visaSponsorship : other.visaSponsorship,
      snippet: richer.snippet.length >= other.snippet.length ? richer.snippet : other.snippet,
    });
  }
  return [...groups.values()];
}

function uniqueSources(values: string[]) {
  return [...new Set(values.map((item) => sourceLabel(item)).filter(Boolean))];
}

export function isUaeEmirate(value: string) {
  return (UAE_EMIRATES as readonly string[]).includes(value);
}
