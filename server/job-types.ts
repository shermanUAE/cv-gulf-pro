export const GULF_COUNTRIES = ["UAE", "KSA", "Qatar", "Kuwait", "Bahrain", "Oman"] as const;
export type GulfCountry = (typeof GULF_COUNTRIES)[number];

export const UAE_EMIRATES = [
  "Dubai",
  "Abu Dhabi",
  "Sharjah",
  "Ajman",
  "Ras Al Khaimah",
  "Fujairah",
  "Umm Al Quwain",
] as const;

export type RecencyFilter = "24h" | "3d" | "7d" | "30d";
export type JobTypeFilter = "full-time" | "part-time" | "contract" | "internship" | "temporary" | "remote";
export type VisaSponsorship = true | false | "unknown";
export type SalaryPeriod = "hour" | "day" | "week" | "month" | "year";

export type JobSalary = {
  min: number | null;
  max: number | null;
  currency: string | null;
  period: SalaryPeriod | null;
};

export type AggregatedJob = {
  id: string;
  title: string;
  company: string;
  location: string;
  emirate: string;
  country: GulfCountry | "";
  salary: JobSalary;
  salaryLabel: string;
  postedAt: string | null;
  jobType: string;
  source: string;
  sources: string[];
  applyUrl: string;
  visaSponsorship: VisaSponsorship;
  snippet: string;
  workMode: string;
};

export type JobSearchQuery = {
  keywords: string;
  country: GulfCountry;
  emirate: string;
  recency: RecencyFilter | "";
  jobType: JobTypeFilter | "";
  salaryMin: number | null;
  source: string;
  limit: number;
  page: number;
  offset: number;
};

export type JobAdapter = {
  id: string;
  label: string;
  configured: () => boolean;
  search: (query: JobSearchQuery, signal: AbortSignal) => Promise<AggregatedJob[]>;
};

export const COUNTRY_META: Record<
  GulfCountry,
  { iso: string; joobleHost: string; names: string[]; currency: string }
> = {
  UAE: { iso: "ae", joobleHost: "ae.jooble.org", names: ["united arab emirates", "uae", "dubai", "abu dhabi"], currency: "AED" },
  KSA: { iso: "sa", joobleHost: "sa.jooble.org", names: ["saudi arabia", "ksa", "riyadh", "jeddah"], currency: "SAR" },
  Qatar: { iso: "qa", joobleHost: "qa.jooble.org", names: ["qatar", "doha"], currency: "QAR" },
  Kuwait: { iso: "kw", joobleHost: "kw.jooble.org", names: ["kuwait"], currency: "KWD" },
  Bahrain: { iso: "bh", joobleHost: "bh.jooble.org", names: ["bahrain", "manama"], currency: "BHD" },
  Oman: { iso: "om", joobleHost: "om.jooble.org", names: ["oman", "muscat"], currency: "OMR" },
};
