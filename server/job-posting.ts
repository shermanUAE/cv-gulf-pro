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

export function boardNameFromUrl(url: string): string {
  try {
    const host = hostOfUrl(url).toLowerCase();
    if (host.includes("linkedin")) return "LinkedIn";
    if (host.includes("indeed")) return "Indeed";
    if (host.includes("bayt")) return "Bayt";
    if (host.includes("gulftalent")) return "GulfTalent";
    if (host.includes("naukrigulf") || host.includes("naukri")) return "NaukriGulf";
    if (host.includes("dubizzle")) return "Dubizzle";
    if (host.includes("glassdoor")) return "Glassdoor";
    if (host.includes("jooble")) return "Jooble";
    if (host.includes("gulfcareers")) return "Gulf Careers";
    if (host.includes("edarabia")) return "Edarabia";
    return "Web";
  } catch {
    return "Web";
  }
}

export function decodeEntities(text: string): string {
  return text
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/[\u200e\u200f\u061c]/g, "");
}

export function stripTags(html: string): string {
  return decodeEntities(html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
}

export { uaeMention };
