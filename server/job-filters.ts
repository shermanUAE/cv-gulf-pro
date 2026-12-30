import { collapse } from "./job-normalize.js";
import type { AggregatedJob, JobSearchQuery, RecencyFilter } from "./job-types.js";

const RECENCY_MS: Record<RecencyFilter, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "3d": 3 * 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

export function applyJobFilters(jobs: AggregatedJob[], query: JobSearchQuery): AggregatedJob[] {
  return jobs.filter((job) => {
    if (query.country && job.country && job.country !== query.country) return false;
    if (query.country === "UAE" && query.emirate && !/united arab emirates|^uae$/i.test(query.emirate)) {
      const wanted = collapse(query.emirate);
      const place = collapse(`${job.emirate} ${job.location}`);
      if (wanted && !place.includes(wanted) && !/united arab emirates/.test(place)) return false;
    }
    if (query.jobType) {
      const type = collapse(`${job.jobType} ${job.workMode} ${job.title}`);
      if (query.jobType === "remote") {
        if (!/remote/.test(type)) return false;
      } else if (job.jobType && job.jobType !== query.jobType) {
        return false;
      }
    }
    if (query.source) {
      const wanted = collapse(query.source);
      const labels = [job.source, ...job.sources].map(collapse);
      if (!labels.some((label) => label.includes(wanted) || wanted.includes(label))) return false;
    }
    if (query.salaryMin != null) {
      const ceiling = job.salary.max ?? job.salary.min;
      if (ceiling != null && ceiling < query.salaryMin) return false;
    }
    if (query.recency && job.postedAt) {
      const posted = Date.parse(job.postedAt);
      if (Number.isFinite(posted) && Date.now() - posted > RECENCY_MS[query.recency]) return false;
    }
    return true;
  });
}
