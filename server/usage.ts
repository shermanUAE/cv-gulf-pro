import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { TERMS_VERSION } from "../src/lib/plan-config.js";
import { readCurrentUser } from "./auth.js";
import { getSigningSecret } from "./secret.js";
import { getFeatureFlags } from "./feature-flags.js";
import { json } from "./http.js";
import { getPlanConfig } from "./plan-config.js";
import { recordCreditPackSale } from "./ai-metering.js";
import { computePaynowHash, parseWebhookFields } from "./payments-paynow.js";
import { isPaidStatus, isPaynowPollUrl, normalizeAmount, pollPaynowStatus, verifyPaynowFieldsHash } from "./paynow-verify.js";
import { isProductionRuntime } from "./secret.js";
import { platformStatus } from "./status.js";
import { requireCronAuth } from "./cron-auth.js";
import {
  checkAndSetPersistentSignals,
  claimWebhookIdempotency,
  getDailyCounter,
  hashIdentifier,
  incrementDailyCounter,
  redisGetJson,
  redisSetJson,
} from "./ratelimit.js";

export type UsageResource = "cv" | "cover_letter" | "mock_interview" | "guide_download";

export interface UserUsageRecord {
  userId: string;
  email: string;
  counters: Record<UsageResource, number>;
  credits: number;
  extraMockInterviewsUnlocked: number;
  suspended: boolean;
  termsVersionAccepted?: string;
  termsAcceptedAt?: string;
  customCvCap?: number;
  customCoverLetterCap?: number;
}

export interface UsageEvent {
  id: string;
  userId: string | null;
  resource: string;
  action: string;
  costUnits: number;
  ipHash: string;
  createdAt: string;
}

export interface MockInterviewRecording {
  id: string;
  userId: string;
  status: "pending" | "completed" | "deleted";
  recordingPath: string | null;
  scoreJson?: Record<string, unknown>;
  paid: boolean;
  paymentRef?: string;
  consentGiven: boolean;
  retainUntil: string;
  createdAt: string;
}

interface PendingAddonOrder {
  reference: string;
  userId: string;
  email: string;
  addonType: "extra_mock_interview" | "credit_pack_25";
  amountAed: number;
  amountUsd?: number;
  amount: string;
  currency: "USD";
  status: "pending" | "paid" | "failed";
  createdAt: number;
  pollUrl?: string;
}

interface VisitorDraft {
  token: string;
  type: "cover_letter" | "guide_download";
  content: string;
  createdAt: string;
  claimedByUserId?: string;
}

const usageMap = new Map<string, UserUsageRecord>();
const usageEvents: UsageEvent[] = [];
const mockRecordings = new Map<string, MockInterviewRecording>();
const addonOrders = new Map<string, PendingAddonOrder>();
const visitorDrafts = new Map<string, VisitorDraft>();

const VISITOR_COOKIE = "cvgp_visitor";

export function signToken(payload: object): string {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = createHmac("sha256", getSigningSecret()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

export function verifySignedToken<T>(token: string | undefined): T | null {
  if (!token) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  let secret: string;
  try {
    secret = getSigningSecret();
  } catch {
    return null;
  }
  const expected = createHmac("sha256", secret).update(body).digest("base64url");
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

export function clientIp(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const realIp = request.headers.get("x-real-ip")?.trim();
  return forwarded || realIp || "127.0.0.1";
}

export function readCookie(request: Request, name: string): string | undefined {
  const raw = request.headers.get("cookie") || "";
  for (const part of raw.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return undefined;
}

export async function getOrCreateUserUsage(userId: string, email = ""): Promise<UserUsageRecord> {
  const existing = usageMap.get(userId);
  if (existing) {
    if (email && !existing.email) existing.email = email;
    return existing;
  }
  const remote = await redisGetJson<UserUsageRecord>(`usage:${userId}`).catch(() => null);
  if (remote) {
    usageMap.set(userId, remote);
    return remote;
  }
  const created: UserUsageRecord = {
    userId,
    email,
    counters: { cv: 0, cover_letter: 0, mock_interview: 0, guide_download: 0 },
    credits: 0,
    extraMockInterviewsUnlocked: 0,
    suspended: false,
  };
  usageMap.set(userId, created);
  return created;
}

async function persistUserUsage(record: UserUsageRecord): Promise<void> {
  usageMap.set(record.userId, record);
  await redisSetJson(`usage:${record.userId}`, record).catch(() => undefined);
}

export function logUsageEvent(input: {
  userId: string | null;
  resource: string;
  action: string;
  costUnits?: number;
  ip?: string;
}) {
  usageEvents.push({
    id: crypto.randomUUID(),
    userId: input.userId,
    resource: input.resource,
    action: input.action,
    costUnits: input.costUnits ?? 0,
    ipHash: hashIdentifier(input.ip || "unknown"),
    createdAt: new Date().toISOString(),
  });
  if (usageEvents.length > 5000) usageEvents.splice(0, usageEvents.length - 5000);
}

export async function checkResourceEntitlement(input: {
  userId: string;
  email?: string;
  isPaidMember: boolean;
  resource: UsageResource;
  aiBucket?: "cv_cover" | "insights";
}): Promise<{ allowed: boolean; code?: string; message?: string; willUseCredit?: boolean }> {
  const config = await getPlanConfig();
  const record = await getOrCreateUserUsage(input.userId, input.email);

  if (record.suspended) {
    return {
      allowed: false,
      code: "account_suspended",
      message: "Your account is currently under review. Please contact support@cvgulfpro.com.",
    };
  }

  // Daily AI limits always apply — credit packs NEVER bypass the daily limit
  if (input.aiBucket === "cv_cover") {
    const dailyUsed = await getDailyCounter("ai_daily_cv_cover", input.userId);
    if (dailyUsed >= config.dailyAiCvCoverLimit) {
      return {
        allowed: false,
        code: "daily_ai_limit",
        message: "You have reached today’s limit. It resets at midnight.",
      };
    }
  } else if (input.aiBucket === "insights") {
    const dailyUsed = await getDailyCounter("ai_daily_insights", input.userId);
    if (dailyUsed >= config.dailyAiInsightsLimit) {
      return {
        allowed: false,
        code: "daily_ai_limit",
        message: "You have reached today’s limit. It resets at midnight.",
      };
    }
  }

  if (input.resource === "cv") {
    const cap = record.customCvCap ?? config.cvLifetimeCap;
    if (record.counters.cv >= cap) {
      if (record.credits > 0) return { allowed: true, willUseCredit: true };
      return {
        allowed: false,
        code: "cv_cap_reached",
        message: `You have reached the fair-use limit of ${cap} CVs. You can add a ${config.creditPack25Credits}-generation credit pack (USD ${config.creditPack25PriceUsd.toFixed(2)}) or contact support@cvgulfpro.com.`,
      };
    }
  }

  if (input.resource === "cover_letter") {
    const cap = record.customCoverLetterCap ?? config.coverLetterLifetimeCap;
    if (record.counters.cover_letter >= cap) {
      if (record.credits > 0) return { allowed: true, willUseCredit: true };
      return {
        allowed: false,
        code: "cover_letter_cap_reached",
        message: `You have reached the fair-use limit of ${cap} cover letters. You can add a ${config.creditPack25Credits}-generation credit pack (USD ${config.creditPack25PriceUsd.toFixed(2)}) or contact support@cvgulfpro.com.`,
      };
    }
  }

  if (input.resource === "mock_interview") {
    const allowedTotal = config.includedMockInterviews + record.extraMockInterviewsUnlocked;
    if (record.counters.mock_interview >= allowedTotal) {
      return {
        allowed: false,
        code: "mock_interview_payment_required",
        message: `Your included mock interview has been used. Unlock an extra mock interview for USD ${config.extraMockInterviewUsd.toFixed(2)} before starting.`,
      };
    }
  }

  if (input.resource === "guide_download") {
    const limit = input.isPaidMember ? config.paidGuideDownloads : config.visitorFreeGuideDownloads;
    if (record.counters.guide_download >= limit) {
      return {
        allowed: false,
        code: "guide_download_cap_reached",
        message: input.isPaidMember
          ? `You have used all ${limit} included UAE Guide downloads. Contact support@cvgulfpro.com if you need additional access.`
          : `You have used your ${limit} free UAE Guide download. Upgrade to Member Lifetime Access (${config.memberPriceAed} AED) for ${config.paidGuideDownloads} guide downloads.`,
      };
    }
  }

  return { allowed: true };
}

/** Increment counters ONLY on successful generation or download */
export async function recordSuccessfulUsage(input: {
  userId: string;
  email?: string;
  resource: UsageResource;
  aiBucket?: "cv_cover" | "insights";
  usedCredit?: boolean;
  ip?: string;
  costUnits?: number;
}): Promise<UserUsageRecord> {
  const record = await getOrCreateUserUsage(input.userId, input.email);
  record.counters[input.resource] = (record.counters[input.resource] || 0) + 1;
  if (input.usedCredit && record.credits > 0) {
    record.credits -= 1;
  }
  await persistUserUsage(record);

  if (input.aiBucket === "cv_cover") {
    await incrementDailyCounter("ai_daily_cv_cover", input.userId, 1).catch(() => undefined);
  } else if (input.aiBucket === "insights") {
    await incrementDailyCounter("ai_daily_insights", input.userId, 1).catch(() => undefined);
  }

  logUsageEvent({
    userId: input.userId,
    resource: input.resource,
    action: "consumed",
    costUnits: input.costUnits ?? 1,
    ip: input.ip,
  });
  return record;
}

export async function rollbackMockInterviewUsage(userId: string, email = ""): Promise<UserUsageRecord> {
  const record = await getOrCreateUserUsage(userId, email);
  record.counters.mock_interview = Math.max(0, (record.counters.mock_interview || 0) - 1);
  await persistUserUsage(record);
  return record;
}

export async function grantCreditsToUser(userId: string, credits: number, email = ""): Promise<UserUsageRecord> {
  const record = await getOrCreateUserUsage(userId, email);
  record.credits += credits;
  await persistUserUsage(record);
  return record;
}

export async function unlockExtraMockInterview(userId: string, email = ""): Promise<UserUsageRecord> {
  const record = await getOrCreateUserUsage(userId, email);
  record.extraMockInterviewsUnlocked += 1;
  await persistUserUsage(record);
  return record;
}

export async function setUserSuspension(userId: string, suspended: boolean): Promise<UserUsageRecord> {
  const record = await getOrCreateUserUsage(userId);
  record.suspended = suspended;
  await persistUserUsage(record);
  return record;
}

export async function adjustUserQuota(userId: string, patch: { customCvCap?: number; customCoverLetterCap?: number }): Promise<UserUsageRecord> {
  const record = await getOrCreateUserUsage(userId);
  if (typeof patch.customCvCap === "number") record.customCvCap = patch.customCvCap;
  if (typeof patch.customCoverLetterCap === "number") record.customCoverLetterCap = patch.customCoverLetterCap;
  await persistUserUsage(record);
  return record;
}

export function listTrackedUsers(): UserUsageRecord[] {
  return Array.from(usageMap.values());
}

/** Route: GET /api/usage/me */
export async function usageMeRoute(request: Request): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Method not allowed", code: "method" }, 405);
  const user = await readCurrentUser(request);
  if (!user) return json({ error: "Authentication required", code: "unauthorized" }, 401);
  const config = await getPlanConfig();
  const record = await getOrCreateUserUsage(user.id, user.email);
  const dailyCvCover = await getDailyCounter("ai_daily_cv_cover", user.id).catch(() => 0);
  const dailyInsights = await getDailyCounter("ai_daily_insights", user.id).catch(() => 0);
  return json({
    userId: user.id,
    counters: record.counters,
    credits: record.credits,
    extraMockInterviewsUnlocked: record.extraMockInterviewsUnlocked,
    dailyAiCvCoverUsed: dailyCvCover,
    dailyAiInsightsUsed: dailyInsights,
    termsVersionAccepted: record.termsVersionAccepted ?? null,
    termsAcceptedAt: record.termsAcceptedAt ?? null,
    currentTermsVersion: TERMS_VERSION,
    limits: {
      cvCap: record.customCvCap ?? config.cvLifetimeCap,
      coverLetterCap: record.customCoverLetterCap ?? config.coverLetterLifetimeCap,
      dailyAiCvCoverLimit: config.dailyAiCvCoverLimit,
      dailyAiInsightsLimit: config.dailyAiInsightsLimit,
      includedMockInterviews: config.includedMockInterviews + record.extraMockInterviewsUnlocked,
      guideDownloadLimit: user.unlocked ? config.paidGuideDownloads : config.visitorFreeGuideDownloads,
      creditPack25PriceAed: config.creditPack25PriceAed,
      creditPack25PriceUsd: config.creditPack25PriceUsd,
      extraMockInterviewUsd: config.extraMockInterviewUsd,
      creditPack25Credits: config.creditPack25Credits,
      extraMockInterviewAed: config.extraMockInterviewAed,
    },
  });
}

const RecordUsageSchema = z
  .object({
    resource: z.enum(["cv", "cover_letter", "mock_interview", "guide_download"]),
  })
  .strict();

/** Route: POST /api/usage/record — records download/consumption events (e.g. CV or UAE Guide download) */
export async function usageRecordRoute(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);
  const flags = getFeatureFlags();
  const user = await readCurrentUser(request);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body", code: "invalid_json" }, 400);
  }
  const parsed = RecordUsageSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: "Invalid usage payload", code: "validation_error" }, 400);
  }

  if (!flags.usageLimits) {
    return json({ allowed: true, recorded: false, flagOff: true });
  }

  if (!user) {
    if (parsed.data.resource === "guide_download") {
      return json(
        {
          allowed: false,
          code: "signup_required",
          message: "Create a free account to claim your 1 free UAE Relocation Guide download.",
        },
        401,
      );
    }
    return json({ error: "Authentication required", code: "unauthorized" }, 401);
  }

  const check = await checkResourceEntitlement({
    userId: user.id,
    email: user.email,
    isPaidMember: user.unlocked,
    resource: parsed.data.resource,
  });
  if (!check.allowed) {
    return json({ allowed: false, code: check.code, message: check.message }, 429);
  }

  const updated = await recordSuccessfulUsage({
    userId: user.id,
    email: user.email,
    resource: parsed.data.resource,
    usedCredit: check.willUseCredit,
    ip: clientIp(request),
    costUnits: 0,
  });

  return json({ allowed: true, recorded: true, counters: updated.counters, credits: updated.credits });
}

const TermsAcceptSchema = z
  .object({
    termsVersion: z.string().min(3).max(40).default(TERMS_VERSION),
  })
  .strict();

/** Route: POST /api/usage/terms-accept */
export async function termsAcceptRoute(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);
  const user = await readCurrentUser(request);
  if (!user) return json({ error: "Authentication required", code: "unauthorized" }, 401);
  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const parsed = TermsAcceptSchema.safeParse(body);
  if (!parsed.success) return json({ error: "Invalid payload", code: "validation_error" }, 400);

  const record = await getOrCreateUserUsage(user.id, user.email);
  record.termsVersionAccepted = parsed.data.termsVersion;
  record.termsAcceptedAt = new Date().toISOString();
  await persistUserUsage(record);
  logUsageEvent({ userId: user.id, resource: "terms", action: `accepted:${parsed.data.termsVersion}`, ip: clientIp(request) });
  return json({ ok: true, termsVersion: record.termsVersionAccepted, acceptedAt: record.termsAcceptedAt });
}

const VisitorFreeSchema = z
  .object({
    type: z.enum(["cover_letter", "guide_download"]),
    deviceHash: z.string().trim().min(4).max(128).optional(),
    contentPreview: z.string().max(4000).optional(),
  })
  .strict();

/** Route: POST /api/usage/visitor-free — tracks 1 free visitor cover letter / guide by cookie + IP hash + device hash */
export async function visitorFreeRoute(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON", code: "invalid_json" }, 400);
  }
  const parsed = VisitorFreeSchema.safeParse(body);
  if (!parsed.success) return json({ error: "Invalid payload", code: "validation_error" }, 400);

  const purpose = parsed.data.type === "cover_letter" ? "free_cover_letter" : "free_guide";
  const existingCookie = readCookie(request, VISITOR_COOKIE);
  const decoded = verifySignedToken<{ vid: string }>(existingCookie);
  const visitorId = decoded?.vid || randomBytes(12).toString("hex");
  const ipHash = hashIdentifier(clientIp(request));
  const deviceHash = hashIdentifier(parsed.data.deviceHash || request.headers.get("user-agent") || "ua");

  const result = await checkAndSetPersistentSignals(
    purpose,
    [`vid:${visitorId}`, `ip:${ipHash}`, `dev:${deviceHash}`],
    true,
    true,
  );

  if (result.redisUnavailable) {
    return json({ error: "Service temporarily unavailable. Please try again shortly.", code: "redis_unavailable" }, 503);
  }

  if (!result.allowed) {
    return json(
      {
        allowed: false,
        code: "visitor_free_limit_reached",
        message:
          parsed.data.type === "cover_letter"
            ? "You have already used your 1 free cover letter generation. Create an account to continue."
            : "You have already claimed your 1 free UAE Guide download. Create an account or log in to continue.",
      },
      429,
    );
  }

  const draftId = crypto.randomUUID();
  visitorDrafts.set(draftId, {
    token: visitorId,
    type: parsed.data.type,
    content: parsed.data.contentPreview ?? "",
    createdAt: new Date().toISOString(),
  });

  const signedCookie = signToken({ vid: visitorId });
  return new Response(
    JSON.stringify({
      allowed: true,
      draftId,
      downloadGated: true,
      message: "Preview ready. Sign up or log in with a verified email to download.",
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json",
        "Set-Cookie": `${VISITOR_COOKIE}=${encodeURIComponent(signedCookie)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=31536000`,
      },
    },
  );
}

/** Route: POST /api/payments/addon/initiate & /api/payments/addon/webhook (extra mock interview & 25-generation credit pack, charged in USD by PayNow) */
const AddonInitiateSchema = z
  .object({
    addonType: z.enum(["extra_mock_interview", "credit_pack_25"]),
  })
  .strict();

export async function addonInitiateRoute(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);
  const user = await readCurrentUser(request);
  if (!user) return json({ error: "Please log in first.", code: "unauthorized" }, 401);
  if (!user.emailVerified) return json({ error: "Verify your email before starting checkout.", code: "email_unverified" }, 403);

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON", code: "invalid_json" }, 400);
  }
  const parsed = AddonInitiateSchema.safeParse(body);
  if (!parsed.success) return json({ error: "Invalid add-on type", code: "validation_error" }, 400);

  const config = await getPlanConfig();
  const amountAed =
    parsed.data.addonType === "extra_mock_interview"
      ? config.extraMockInterviewAed
      : config.creditPack25PriceAed;
  // PayNow merchant account settles in USD: charge the USD price.
  const amountUsd =
    parsed.data.addonType === "extra_mock_interview"
      ? config.extraMockInterviewUsd
      : config.creditPack25PriceUsd;
  const paynowAmount = amountUsd.toFixed(2);
  const reference = `CVGP-ADDON-${Date.now()}-${randomBytes(4).toString("hex").toUpperCase()}`;

  const order: PendingAddonOrder = {
    reference,
    userId: user.id,
    email: user.email,
    addonType: parsed.data.addonType,
    amountAed,
    amountUsd,
    amount: paynowAmount,
    currency: "USD",
    status: "pending",
    createdAt: Date.now(),
  };

  const integrationId = process.env.PAYNOW_INTEGRATION_ID?.trim();
  const integrationKey = process.env.PAYNOW_INTEGRATION_KEY?.trim();
  const configured = Boolean(integrationId && integrationKey);
  const base = {
    ok: true,
    reference,
    addonType: order.addonType,
    amount: paynowAmount,
    amountUsd,
    amountAed,
    currency: "USD" as const,
    paymentProviderConfigured: configured,
  };
  if (!configured || !integrationId || !integrationKey) {
    return json(
      {
        configured: false,
        code: "paynow_not_configured",
        error: "Payment could not be started. Please try again or contact support@cvgulfpro.com.",
      },
      503,
    );
  }

  const origin = new URL(request.url).origin;
  void origin;
  const fields: Record<string, string> = {
    id: integrationId,
    reference,
    amount: paynowAmount,
    additionalinfo:
      order.addonType === "extra_mock_interview"
        ? "CV Gulf Pro - Extra Mock Interview (" + paynowAmount + " USD)"
        : "CV Gulf Pro - " + String(config.creditPack25Credits) + " Generation Credit Pack (" + paynowAmount + " USD)",
    returnurl: process.env.PAYNOW_RETURN_URL?.trim() || "https://www.cvgulfpro.com/dashboard?payment=return",
    resulturl: "https://www.cvgulfpro.com/api/payments/addon/webhook",
    authemail: user.email,
    status: "Message",
  };
  fields.hash = computePaynowHash(fields, integrationKey);
  const endpoint = process.env.PAYNOW_INITIATE_URL?.trim() || "https://www.paynow.co.zw/interface/initiatetransaction";
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams(fields).toString(),
      signal: AbortSignal.timeout(15_000),
    });
    const parsedResponse = Object.fromEntries(new URLSearchParams(await response.text()).entries());
    if (parsedResponse.status?.toLowerCase() !== "ok" || !parsedResponse.browserurl) {
      const detail = String(parsedResponse.error || parsedResponse.status || "non-ok");
      console.error("[paynow] addon initiate failed:", detail.replace(/[A-Z0-9._%+*-]+@[A-Z0-9.*-]+\.[A-Z*]{2,}(?:\.[A-Z*]{2,})?/gi, "[redacted-email]").slice(0, 300));
      return json({ ...base, ok: false, redirectUrl: null, error: "Payment could not be started. Please try again or contact support@cvgulfpro.com." }, 502);
    }
    if (!verifyPaynowFieldsHash(parsedResponse, integrationKey)) {
      return json({ ...base, ok: false, redirectUrl: null, error: "PayNow initiation could not be verified.", code: "invalid_initiation_hash" }, 502);
    }
    if (parsedResponse.pollurl && !isPaynowPollUrl(parsedResponse.pollurl)) {
      return json({ ...base, ok: false, redirectUrl: null, error: "PayNow initiation could not be verified.", code: "invalid_poll_url" }, 502);
    }
    if (parsedResponse.pollurl) order.pollUrl = parsedResponse.pollurl;
    await saveAddonOrder(order);
    return json({
      ...base,
      redirectUrl: parsedResponse.browserurl,
      pollUrl: parsedResponse.pollurl || null,
      message: "Complete payment on PayNow to unlock automatically via webhook.",
    });
  } catch {
    return json({ ...base, ok: false, redirectUrl: null, error: "Could not reach PayNow right now. Please try again shortly." }, 502);
  }
}

const AddonWebhookSchema = z.object({
  reference: z.string().min(4),
  status: z.string().min(2),
  amount: z.string().min(1),
  currency: z.string().optional(),
  eventId: z.string().optional(),
  hash: z.string().min(16),
});

async function addonRedis(command: (string | number)[]) {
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

function parseAddonOrder(raw: unknown): PendingAddonOrder | null {
  if (!raw) return null;
  if (typeof raw === "object") return raw as PendingAddonOrder;
  if (typeof raw !== "string") return null;
  try {
    return JSON.parse(raw) as PendingAddonOrder;
  } catch {
    return null;
  }
}

async function loadAddonOrder(reference: string): Promise<PendingAddonOrder | null> {
  const raw = await addonRedis(["GET", `cvgulf:addon:order:${reference}`]);
  const fromRedis = parseAddonOrder(raw);
  if (fromRedis) return fromRedis;
  if (isProductionRuntime()) return null;
  return addonOrders.get(reference) || (await redisGetJson<PendingAddonOrder>(`addon_order:${reference}`).catch(() => null));
}

async function saveLatestAddonReference(userId: string, reference: string) {
  if (process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim()) {
    await addonRedis(["SET", `cvgulf:addon:latest:${userId}`, reference, "EX", 60 * 60 * 24 * 7]);
  }
}

async function loadLatestAddonReference(userId: string): Promise<string | null> {
  if (isProductionRuntime() && !(process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim())) {
    return null;
  }
  const raw = await addonRedis(["GET", `cvgulf:addon:latest:${userId}`]);
  return typeof raw === "string" && raw ? raw : null;
}

async function saveAddonOrder(order: PendingAddonOrder): Promise<void> {
  addonOrders.set(order.reference, order);
  await redisSetJson(`addon_order:${order.reference}`, order, 60 * 60 * 24 * 7).catch(() => undefined);
  if (process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim()) {
    await addonRedis(["SET", `cvgulf:addon:order:${order.reference}`, JSON.stringify(order), "EX", 60 * 60 * 24 * 7]);
  }
  await saveLatestAddonReference(order.userId, order.reference);
}

const addonMemoryLocks = new Map<string, Promise<void>>();

function addonLockKey(reference: string) {
  return `cvgulf:addon:lock:${reference}`;
}

async function withAddonLock<T>(reference: string, work: () => Promise<T>): Promise<T> {
  const previous = addonMemoryLocks.get(reference) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current);
  addonMemoryLocks.set(reference, chained);
  await previous;
  const token = randomBytes(8).toString("hex");
  let redisLocked = false;
  if (platformStatus().storageConfigured) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const locked = await addonRedis(["SET", addonLockKey(reference), token, "NX", "EX", 8]);
      if (locked === "OK") {
        redisLocked = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!redisLocked) {
      release();
      if (addonMemoryLocks.get(reference) === chained) addonMemoryLocks.delete(reference);
      throw new Error("payment_lock_unavailable");
    }
  }
  try {
    return await work();
  } finally {
    if (redisLocked) {
      const held = await addonRedis(["GET", addonLockKey(reference)]);
      if (held === token) await addonRedis(["DEL", addonLockKey(reference)]);
    }
    release();
    if (addonMemoryLocks.get(reference) === chained) addonMemoryLocks.delete(reference);
  }
}

async function fulfillAddonOrder(order: PendingAddonOrder): Promise<PendingAddonOrder> {
  return withAddonLock(order.reference, async () => {
    const current = (await loadAddonOrder(order.reference)) ?? order;
    if (current.status === "paid") return current;
    current.status = "paid";
    await saveAddonOrder(current);
    const config = await getPlanConfig();
    if (current.addonType === "extra_mock_interview") {
      await unlockExtraMockInterview(current.userId, current.email);
    } else if (current.addonType === "credit_pack_25") {
      await grantCreditsToUser(current.userId, config.creditPack25Credits, current.email);
      recordCreditPackSale(current.amountUsd ? Number((current.amountUsd * config.aedPerUsd).toFixed(2)) : current.amountAed);
    }
    logUsageEvent({ userId: current.userId, resource: current.addonType, action: `webhook_paid:${current.reference}` });
    return current;
  });
}

async function settleAddonFromPoll(order: PendingAddonOrder): Promise<PendingAddonOrder> {
  if (order.status !== "pending" || !order.pollUrl) return order;
  const integrationKey = process.env.PAYNOW_INTEGRATION_KEY?.trim();
  if (!integrationKey || !isPaynowPollUrl(order.pollUrl)) return order;
  const polled = await pollPaynowStatus(order.pollUrl, integrationKey);
  if (!polled || !isPaidStatus(polled.status)) return order;
  if (polled.reference && polled.reference !== order.reference) return order;
  if (!polled.amount || normalizeAmount(polled.amount) !== normalizeAmount(order.amount)) return order;
  try {
    return await fulfillAddonOrder(order);
  } catch {
    return order;
  }
}

export async function addonWebhookRoute(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);
  const integrationKey = process.env.PAYNOW_INTEGRATION_KEY?.trim();
  if (!integrationKey) {
    return json({ error: "Webhook verification key not configured", code: "not_configured" }, 503);
  }

  const parsedBody = await parseWebhookFields(request);
  if (parsedBody instanceof Response) return parsedBody;
  const rawPayload = parsedBody.fields;
  if (!rawPayload.amount?.trim()) {
    return json({ error: "Payment amount is required.", code: "amount_missing" }, 400);
  }
  const parsed = AddonWebhookSchema.safeParse(rawPayload);
  if (!parsed.success) {
    return json({ error: "Invalid webhook payload", code: "validation_error" }, 400);
  }

  if (!verifyPaynowFieldsHash(rawPayload, integrationKey)) {
    return json({ error: "Invalid webhook signature", code: "invalid_signature" }, 403);
  }

  const order = await loadAddonOrder(parsed.data.reference);
  if (!order) {
    return json({ error: "Order not found", code: "unknown_reference" }, 404);
  }

  if (normalizeAmount(parsed.data.amount) !== normalizeAmount(order.amount || order.amountUsd || 0)) {
    return json({ error: "Payment amount does not match the stored order.", code: "amount_mismatch" }, 409);
  }
  if (rawPayload.currency && rawPayload.currency.toUpperCase() !== order.currency) {
    return json({ error: "Payment currency does not match the stored order.", code: "currency_mismatch" }, 409);
  }

  if (order.status === "paid") {
    return json({ ok: true, unlocked: order.addonType, idempotentDuplicate: true });
  }

  const normalizedStatus = parsed.data.status.toLowerCase();
  if (isPaidStatus(normalizedStatus)) {
    if (!order.pollUrl || !isPaynowPollUrl(order.pollUrl)) {
      return json({ error: "Payment could not be verified with PayNow.", code: "poll_unverified" }, 409);
    }
    const polled = await pollPaynowStatus(order.pollUrl, integrationKey);
    if (!polled || !isPaidStatus(polled.status) || (polled.reference && polled.reference !== order.reference) || !polled.amount || normalizeAmount(polled.amount) !== normalizeAmount(order.amount)) {
      return json({ error: "PayNow poll verification failed.", code: "poll_unverified" }, 409);
    }
    let paid: PendingAddonOrder;
    try {
      paid = await fulfillAddonOrder(order);
    } catch {
      return json({ error: "Payment could not be recorded atomically.", code: "payment_lock_unavailable" }, 503);
    }
    const eventId = parsed.data.eventId || `${parsed.data.reference}:${parsed.data.status}`;
    await claimWebhookIdempotency(eventId);
    return json({ ok: true, unlocked: paid.addonType });
  }

  order.status = "failed";
  await saveAddonOrder(order);
  return json({ ok: true, status: "failed" });
}

/** Route: POST/GET/DELETE /api/mock-interview/recording — consent, 15-min signed URL, 90-day retention */
const RecordingCreateSchema = z
  .object({
    consentGiven: z.literal(true),
    recordingPath: z.string().min(3).max(240),
    scoreJson: z.record(z.string(), z.unknown()).optional(),
  })
  .strict();

export async function mockInterviewRecordingRoute(request: Request): Promise<Response> {
  const user = await readCurrentUser(request);
  if (!user) return json({ error: "Authentication required", code: "unauthorized" }, 401);

  if (request.method === "GET") {
    const items = Array.from(mockRecordings.values())
      .filter((r) => r.userId === user.id && r.status !== "deleted")
      .map((r) => {
        const exp = Math.floor(Date.now() / 1000) + 15 * 60; // 15-minute signed URL
        const sig = signToken({ rid: r.id, uid: user.id, exp });
        return {
          ...r,
          signedPlaybackUrl: r.recordingPath ? `/api/mock-interview/recording?id=${r.id}&sig=${encodeURIComponent(sig)}` : null,
          signedUrlExpiresInSeconds: 900,
        };
      });
    return json({ recordings: items });
  }

  if (request.method === "POST") {
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return json({ error: "Invalid JSON", code: "invalid_json" }, 400);
    }
    const parsed = RecordingCreateSchema.safeParse(body);
    if (!parsed.success) {
      return json({ error: "Explicit recording consent is required before saving.", code: "consent_required" }, 400);
    }
    const retainUntil = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString();
    const rec: MockInterviewRecording = {
      id: crypto.randomUUID(),
      userId: user.id,
      status: "completed",
      recordingPath: parsed.data.recordingPath,
      scoreJson: parsed.data.scoreJson,
      paid: true,
      consentGiven: true,
      retainUntil,
      createdAt: new Date().toISOString(),
    };
    mockRecordings.set(rec.id, rec);
    return json({ ok: true, recording: rec });
  }

  if (request.method === "DELETE") {
    const id = new URL(request.url).searchParams.get("id");
    if (!id) return json({ error: "Recording id required", code: "validation_error" }, 400);
    const rec = mockRecordings.get(id);
    if (!rec || rec.userId !== user.id) return json({ error: "Not found", code: "not_found" }, 404);
    rec.status = "deleted";
    rec.recordingPath = null;
    mockRecordings.set(id, rec);
    return json({ ok: true, deleted: id });
  }

  return json({ error: "Method not allowed", code: "method" }, 405);
}

/** Route: GET /api/cron/cleanup-recordings — deletes recordings past 90-day retention */
export async function cleanupRecordingsCronRoute(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "POST") {
    return json({ error: "Method not allowed", code: "method" }, 405);
  }
  const denied = requireCronAuth(request);
  if (denied) return denied;
  const now = Date.now();
  let deleted = 0;
  for (const [id, rec] of mockRecordings.entries()) {
    if (rec.status !== "deleted" && Date.parse(rec.retainUntil) <= now) {
      rec.status = "deleted";
      rec.recordingPath = null;
      mockRecordings.set(id, rec);
      deleted += 1;
    }
  }
  return json({ ok: true, deleted, checkedAt: new Date().toISOString() });
}

export async function addonStatusRoute(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "Method not allowed", code: "method" }, 405);
  const user = await readCurrentUser(request);
  if (!user) return json({ error: "Please log in first.", code: "unauthorized" }, 401);
  const url = new URL(request.url);
  const reference = (url.searchParams.get("reference") || url.searchParams.get("order") || "").trim();
  let order: PendingAddonOrder | null = null;
  if (reference) {
    order = await loadAddonOrder(reference);
  } else {
    const latest = await loadLatestAddonReference(user.id);
    order = latest ? await loadAddonOrder(latest) : null;
    if (!order && !isProductionRuntime()) {
      order = Array.from(addonOrders.values()).filter((item) => item.userId === user.id).sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
    }
  }
  if (!order || order.userId !== user.id) {
    return json({ status: "failed", paid: false, error: "Payment record not found.", source: "server_record" }, 404);
  }
  order = await settleAddonFromPoll(order);
  return json({
    reference: order.reference,
    status: order.status,
    amount: order.amount,
    currency: order.currency,
    addonType: order.addonType,
    paid: order.status === "paid",
    source: "server_record",
  });
}

export function resetUsageStoreForTests() {
  usageMap.clear();
  usageEvents.length = 0;
  mockRecordings.clear();
  addonOrders.clear();
  addonMemoryLocks.clear();
  visitorDrafts.clear();
}
