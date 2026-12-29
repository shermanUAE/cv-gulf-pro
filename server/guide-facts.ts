import { z } from "zod";
import { sendOwnerAlertEmail } from "./ai-metering.js";
import { json } from "./http.js";
import { redisGetJson, redisSetJson } from "./ratelimit.js";

export interface GuideFact {
  id: string;
  topic: string;
  figure: string;
  sourceUrl: string;
  authority: string;
  verifiedAt: string; // ISO date
  verifiedBy: string;
}

const FACTS_KEY = "guide_facts:items";

const DEFAULT_GUIDE_FACTS: GuideFact[] = [
  {
    id: "fact-daily-fine",
    topic: "Standardized daily overstay fine (visit, tourist, and residence visas)",
    figure:
      "AED 50 per day across visit, tourist, and residence visa overstays. Always confirm your exact accrued balance and any applicable administrative or outpass fees directly on the ICP or GDRFA portal.",
    sourceUrl: "https://u.ae/en/information-and-services/visa-and-emirates-id/visa-information/visa-fees",
    authority: "UAE Government Portal (u.ae) / ICP / GDRFA Dubai",
    verifiedAt: "2026-12-23T00:00:00.000Z",
    verifiedBy: "official-portal-check",
  },
  {
    id: "fact-grace-period",
    topic: "Grace period after residence visa cancellation or expiry",
    figure:
      "Typically 30 to 180 days depending on the residence visa category (standard employment vs Golden, Green, or skilled tiers). The exact final grace date is printed on your official cancellation document.",
    sourceUrl: "https://u.ae/en/information-and-services/visa-and-emirates-id/visa-information/general-provisions-for-the-residence-visa",
    authority: "UAE Government Portal (u.ae) / ICP",
    verifiedAt: "2026-12-23T00:00:00.000Z",
    verifiedBy: "official-portal-check",
  },
  {
    id: "fact-icp-fines",
    topic: "Checking & paying federal overstay fines (Abu Dhabi, Sharjah, Ajman, UAQ, RAK, Fujairah)",
    figure:
      "Check and pay federal visa or residency violation fines online through ICP Smart Services (Payment of Visa or Residence Violation Fine) using your passport, Emirates ID, or unified number.",
    sourceUrl: "https://icp.gov.ae/en/",
    authority: "Federal Authority for Identity, Citizenship, Customs and Port Security (ICP)",
    verifiedAt: "2026-12-23T00:00:00.000Z",
    verifiedBy: "official-portal-check",
  },
  {
    id: "fact-gdrfa-dubai",
    topic: "Checking & paying Dubai overstay fines and outpass (leave permit)",
    figure:
      "Dubai-issued visas are handled by GDRFA Dubai (Fine Collection for Violators of Residency Law) online or via authorised Amer centres, including outpass / leave permit applications where required.",
    sourceUrl: "https://www.gdrfad.gov.ae/en",
    authority: "General Directorate of Residency and Foreigners Affairs (GDRFA Dubai)",
    verifiedAt: "2026-12-23T00:00:00.000Z",
    verifiedBy: "official-portal-check",
  },
  {
    id: "fact-mohre-absconding",
    topic: "Employers, sponsored staff & Absence From Work (absconding) reports",
    figure:
      "Mainland employers file Absence From Work reports through MOHRE. Sponsors remain responsible for cancelling work permits and residence visas properly; unresolved reports can block clearance or new permits.",
    sourceUrl: "https://www.mohre.gov.ae/en/services/filing-a-labor-complaint-absence-from-work-2022",
    authority: "Ministry of Human Resources and Emiratisation (MOHRE)",
    verifiedAt: "2026-12-23T00:00:00.000Z",
    verifiedBy: "official-portal-check",
  },
  {
    id: "fact-travel-ban",
    topic: "Checking travel bans and legal cases before departure",
    figure:
      "Check whether a financial case or travel ban exists before travelling via the Dubai Police app / Smart Police Stations (for Dubai cases) or the UAE Public Prosecution portal.",
    sourceUrl: "https://u.ae/en/information-and-services/passport-and-travel/before-you-travel/preliminary-checks",
    authority: "UAE Government Portal (u.ae) / Dubai Police / UAE Public Prosecution",
    verifiedAt: "2026-12-23T00:00:00.000Z",
    verifiedBy: "official-portal-check",
  },
];

let localFacts: GuideFact[] = DEFAULT_GUIDE_FACTS.map((f) => ({ ...f }));

export async function listGuideFacts(): Promise<GuideFact[]> {
  const remote = await redisGetJson<GuideFact[]>(FACTS_KEY).catch(() => null);
  if (remote && remote.length > 0) {
    localFacts = remote;
  }
  return localFacts;
}

export async function upsertGuideFact(fact: GuideFact): Promise<GuideFact[]> {
  const current = await listGuideFacts();
  const idx = current.findIndex((f) => f.id === fact.id);
  const updated = [...current];
  if (idx >= 0) updated[idx] = fact;
  else updated.push(fact);
  localFacts = updated;
  await redisSetJson(FACTS_KEY, updated).catch(() => undefined);
  return updated;
}

export function getStaleFactSummary(facts: GuideFact[], nowMs = Date.now()) {
  const dayMs = 24 * 60 * 60 * 1000;
  const olderThan30 = facts.filter((f) => (nowMs - Date.parse(f.verifiedAt)) / dayMs > 30);
  const olderThan60 = facts.filter((f) => (nowMs - Date.parse(f.verifiedAt)) / dayMs > 60);
  return {
    hasStale60: olderThan60.length > 0,
    stale60Count: olderThan60.length,
    stale30Count: olderThan30.length,
    stale30Ids: olderThan30.map((f) => f.id),
  };
}

/** Route: GET /api/guide-facts */
export async function guideFactsRoute(request: Request): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Method not allowed", code: "method" }, 405);
  const facts = await listGuideFacts();
  const stale = getStaleFactSummary(facts);
  return json({ facts, stale });
}

const AskSchema = z.object({ question: z.string().trim().min(3).max(300) }).strict();

/** Route: POST /api/guide-facts/ask — answers STRICTLY from stored guide_facts with source citations */
export async function guideFactsAskRoute(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON", code: "invalid_json" }, 400);
  }
  const parsed = AskSchema.safeParse(body);
  if (!parsed.success) return json({ error: "Please enter a short question (3–300 characters).", code: "validation_error" }, 400);

  const facts = await listGuideFacts();
  const tokens = parsed.data.question
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3);

  const scored = facts
    .map((fact) => {
      const hay = `${fact.topic} ${fact.figure} ${fact.authority}`.toLowerCase();
      const score = tokens.reduce((acc, t) => acc + (hay.includes(t) ? 1 : 0), 0);
      return { fact, score };
    })
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);

  if (scored.length === 0) {
    return json({
      answer:
        "No verified fact in our guide directly matches that question. Please confirm directly with ICP (icp.gov.ae), GDRFA Dubai (gdrfad.gov.ae), or MOHRE (mohre.gov.ae).",
      citations: [],
      disclaimer: "General information, not legal advice. Rules change. Always confirm with the official authority.",
    });
  }

  return json({
    answer: scored.map((s) => `• ${s.fact.topic}: ${s.fact.figure}`).join("\n"),
    citations: scored.map((s) => ({
      topic: s.fact.topic,
      authority: s.fact.authority,
      sourceUrl: s.fact.sourceUrl,
      verifiedAt: s.fact.verifiedAt,
    })),
    disclaimer: "General information, not legal advice. Rules change. Always confirm with the official authority.",
  });
}

/** Route: GET /api/cron/verify-guide-facts — monthly reminder for facts older than 30 days */
export async function verifyGuideFactsCronRoute(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ error: "Method not allowed", code: "method" }, 405);
  }
  const { requireCronAuth } = await import("./cron-auth.js");
  const denied = requireCronAuth(request);
  if (denied) return denied;
  const facts = await listGuideFacts();
  const summary = getStaleFactSummary(facts);
  if (summary.stale30Count > 0) {
    await sendOwnerAlertEmail(
      `Monthly reminder: ${summary.stale30Count} UAE Overstay Guide fact(s) need re-verification`,
      `${summary.stale30Count} item(s) in guide_facts are older than 30 days (${summary.stale30Ids.join(", ")}). Please re-verify against ICP, GDRFA Dubai, MOHRE, and u.ae in /admin.`,
    );
  }
  return json({ ok: true, ...summary, checkedAt: new Date().toISOString() });
}
