import { createHmac, randomBytes } from "node:crypto";
import { markAccountUnlockedById, readCurrentUser } from "./auth.js";
import { json } from "./http.js";
import { getPlanConfig } from "./plan-config.js";
import {
  computePaynowHash,
  isPaidStatus,
  isPaynowPollUrl,
  normalizeAmount,
  pollPaynowStatus,
  safeEqualHash,
  verifyPaynowFieldsHash,
} from "./paynow-verify.js";
import { isProductionRuntime } from "./secret.js";
import { platformStatus } from "./status.js";

export { computePaynowHash };

export type PendingPayment = {
  reference: string;
  userId: string;
  email: string;
  amount: string;
  currency: "USD";
  status: "pending" | "paid" | "failed";
  createdAt: number;
  paidAt?: number;
  pollUrl?: string;
};

const pendingPayments = new Map<string, PendingPayment>();
const latestByUser = new Map<string, string>();
const memoryLocks = new Map<string, Promise<void>>();

const PAYMENT_TTL_SECONDS = 60 * 60 * 24 * 30;
const PAYNOW_START_FAILED = "Payment could not be started. Please try again or contact support@cvgulfpro.com.";

export function redactEmails(value: string) {
  return value.replace(/[A-Z0-9._%+*-]+@[A-Z0-9.*-]+\.[A-Z*]{2,}(?:\.[A-Z*]{2,})?/gi, "[redacted-email]");
}

function logPaynowInitiateFailure(detail: string) {
  console.error("[paynow] initiate failed:", redactEmails(detail).slice(0, 300));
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

function paymentKey(reference: string) {
  return `cvgulf:paynow:${reference}`;
}

function latestKey(userId: string) {
  return `cvgulf:paynow:latest:${userId}`;
}

function lockKey(reference: string) {
  return `cvgulf:paynow:lock:${reference}`;
}

async function withPaymentLock<T>(reference: string, work: () => Promise<T>): Promise<T> {
  const previous = memoryLocks.get(reference) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current);
  memoryLocks.set(reference, chained);
  await previous;
  const token = randomBytes(8).toString("hex");
  let redisLocked = false;
  if (platformStatus().storageConfigured) {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      const locked = await redisCommand(["SET", lockKey(reference), token, "NX", "EX", 8]);
      if (locked === "OK") {
        redisLocked = true;
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    if (!redisLocked) {
      release();
      if (memoryLocks.get(reference) === chained) memoryLocks.delete(reference);
      throw new Error("payment_lock_unavailable");
    }
  }
  try {
    return await work();
  } finally {
    if (redisLocked) {
      const held = await redisCommand(["GET", lockKey(reference)]);
      if (held === token) await redisCommand(["DEL", lockKey(reference)]);
    }
    release();
    if (memoryLocks.get(reference) === chained) memoryLocks.delete(reference);
  }
}

async function savePayment(record: PendingPayment) {
  pendingPayments.set(record.reference, record);
  latestByUser.set(record.userId, record.reference);
  if (platformStatus().storageConfigured) {
    await redisCommand(["SET", paymentKey(record.reference), JSON.stringify(record), "EX", PAYMENT_TTL_SECONDS]);
    await redisCommand(["SET", latestKey(record.userId), record.reference, "EX", PAYMENT_TTL_SECONDS]);
  }
}

function parsePayment(raw: unknown): PendingPayment | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    return JSON.parse(raw) as PendingPayment;
  } catch {
    return null;
  }
}

export async function loadPayment(reference: string): Promise<PendingPayment | null> {
  if (isProductionRuntime()) {
    if (!platformStatus().storageConfigured) return null;
    const record = parsePayment(await redisCommand(["GET", paymentKey(reference)]));
    if (record) pendingPayments.set(record.reference, record);
    return record;
  }
  const local = pendingPayments.get(reference);
  if (local) return local;
  if (platformStatus().storageConfigured) {
    const record = parsePayment(await redisCommand(["GET", paymentKey(reference)]));
    if (record) pendingPayments.set(record.reference, record);
    return record;
  }
  return null;
}

export async function latestPaymentForUser(userId: string): Promise<PendingPayment | null> {
  if (isProductionRuntime() || platformStatus().storageConfigured) {
    if (isProductionRuntime() && !platformStatus().storageConfigured) return null;
    const reference = await redisCommand(["GET", latestKey(userId)]);
    if (typeof reference === "string" && reference) return loadPayment(reference);
    if (isProductionRuntime()) return null;
  }
  const matches = Array.from(pendingPayments.values()).filter((record) => record.userId === userId);
  matches.sort((a, b) => b.createdAt - a.createdAt);
  return matches[0] ?? null;
}

export function resetPaynowStoreForTests() {
  pendingPayments.clear();
  latestByUser.clear();
  memoryLocks.clear();
}

async function applyPaidMembership(record: PendingPayment): Promise<PendingPayment> {
  return withPaymentLock(record.reference, async () => {
    const current = (await loadPayment(record.reference)) ?? record;
    if (current.status === "paid") return current;
    current.status = "paid";
    current.paidAt = Date.now();
    await savePayment(current);
    await markAccountUnlockedById(current.userId, current.reference);
    return current;
  });
}

async function settlePendingFromPoll(record: PendingPayment): Promise<PendingPayment> {
  if (record.status !== "pending" || !record.pollUrl) return record;
  const integrationKey = process.env.PAYNOW_INTEGRATION_KEY?.trim();
  if (!integrationKey || !isPaynowPollUrl(record.pollUrl)) return record;
  const polled = await pollPaynowStatus(record.pollUrl, integrationKey);
  if (!polled || !isPaidStatus(polled.status)) return record;
  if (polled.reference && polled.reference !== record.reference) return record;
  if (!polled.amount || normalizeAmount(polled.amount) !== normalizeAmount(record.amount)) return record;
  try {
    return await applyPaidMembership(record);
  } catch {
    return record;
  }
}

/**
 * POST /api/payments/paynow/initiate
 */
export async function paynowInitiateRoute(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);

  const user = await readCurrentUser(request);
  if (!user) {
    return json({ error: "Sign in or create an account before starting checkout.", code: "unauthorized" }, 401);
  }
  if (!user.emailVerified) {
    return json({ error: "Verify your email before starting checkout.", code: "email_unverified" }, 403);
  }
  if (user.unlocked) {
    return json({ alreadyUnlocked: true, unlocked: true, message: "Lifetime Access is already active on this account." }, 200);
  }

  const integrationId = process.env.PAYNOW_INTEGRATION_ID?.trim();
  const integrationKey = process.env.PAYNOW_INTEGRATION_KEY?.trim();
  if (!integrationId || !integrationKey) {
    return json(
      {
        configured: false,
        code: "paynow_not_configured",
        error: "PayNow checkout is ready for activation. Payment gateway credentials have not been configured on the server yet.",
      },
      503,
    );
  }

  const config = await getPlanConfig();
  const amount = config.memberPriceUsd.toFixed(2);
  const origin = new URL(request.url).origin;
  const returnUrl = process.env.PAYNOW_RETURN_URL?.trim() || `${origin}/dashboard?payment=return`;
  const resultUrl = process.env.PAYNOW_RESULT_URL?.trim() || `${origin}/api/payments/paynow/webhook`;
  const reference = `CVGP-${Date.now()}-${randomBytes(3).toString("hex").toUpperCase()}`;

  const fields: Record<string, string> = {
    id: integrationId,
    reference,
    amount,
    additionalinfo: `CV Gulf Pro - AED ${config.memberPriceAed} Lifetime Access (charged as USD ${amount})`,
    returnurl: returnUrl,
    resulturl: resultUrl,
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
    const text = await response.text();
    const parsed = Object.fromEntries(new URLSearchParams(text).entries());
    if (parsed.status?.toLowerCase() !== "ok" || !parsed.browserurl) {
      logPaynowInitiateFailure(parsed.error || parsed.status || text || "non-ok");
      return json(
        {
          configured: true,
          code: "paynow_initiate_failed",
          error: PAYNOW_START_FAILED,
        },
        502,
      );
    }
    if (!verifyPaynowFieldsHash(parsed, integrationKey)) {
      logPaynowInitiateFailure("initiation hash mismatch");
      return json({ configured: true, code: "invalid_initiation_hash", error: "PayNow initiation could not be verified." }, 502);
    }
    if (parsed.pollurl && !isPaynowPollUrl(parsed.pollurl)) {
      logPaynowInitiateFailure("invalid poll url");
      return json({ configured: true, code: "invalid_poll_url", error: "PayNow initiation could not be verified." }, 502);
    }
    await savePayment({
      reference,
      userId: user.id,
      email: user.email,
      amount,
      currency: "USD",
      status: "pending",
      createdAt: Date.now(),
      pollUrl: parsed.pollurl || undefined,
    });
    return json({
      configured: true,
      reference,
      amount,
      amountAed: config.memberPriceAed,
      currency: "USD",
      chargeLabel: `AED ${config.memberPriceAed} (charged as USD ${amount})`,
      redirectUrl: parsed.browserurl,
      pollUrl: parsed.pollurl || null,
    });
  } catch {
    return json(
      {
        configured: true,
        code: "paynow_network_error",
        error: "Could not reach PayNow right now. Please try again shortly.",
      },
      502,
    );
  }
}

export async function parseWebhookFields(request: Request): Promise<{ rawText: string; fields: Record<string, string> } | Response> {
  const rawText = await request.text();
  const contentType = request.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    try {
      const obj = JSON.parse(rawText) as Record<string, unknown>;
      const fields: Record<string, string> = {};
      for (const [k, v] of Object.entries(obj)) fields[k] = String(v ?? "");
      return { rawText, fields };
    } catch {
      return json({ error: "Invalid JSON payload.", code: "invalid" }, 400);
    }
  }
  return { rawText, fields: Object.fromEntries(new URLSearchParams(rawText).entries()) };
}

function verifyWebhookSignature(request: Request, rawText: string, fields: Record<string, string>, integrationKey: string | undefined, webhookSecret: string | undefined): boolean {
  if (integrationKey && fields.hash && verifyPaynowFieldsHash(fields, integrationKey)) return true;
  const hmacHeader = request.headers.get("x-paynow-signature")?.trim();
  if (webhookSecret && hmacHeader) {
    const expectedHmac = createHmac("sha256", webhookSecret).update(rawText).digest("hex");
    return safeEqualHash(hmacHeader, expectedHmac);
  }
  return false;
}

/**
 * POST /api/payments/paynow/webhook
 */
export async function paynowWebhookRoute(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);

  const integrationKey = process.env.PAYNOW_INTEGRATION_KEY?.trim();
  const webhookSecret = process.env.PAYNOW_WEBHOOK_SECRET?.trim();
  if (!integrationKey && !webhookSecret) {
    return json({ error: "PayNow webhook is not configured.", code: "paynow_not_configured" }, 503);
  }

  const parsedBody = await parseWebhookFields(request);
  if (parsedBody instanceof Response) return parsedBody;
  const { rawText, fields } = parsedBody;

  if (!verifyWebhookSignature(request, rawText, fields, integrationKey, webhookSecret)) {
    return json({ error: "Invalid PayNow signature.", code: "invalid_signature" }, 403);
  }

  const reference = (fields.reference ?? "").trim();
  const status = (fields.status ?? "").trim().toLowerCase();
  if (!reference) return json({ error: "Missing payment reference.", code: "invalid" }, 400);
  if (!fields.amount?.trim()) {
    return json({ error: "Payment amount is required.", code: "amount_missing", unlocked: false }, 400);
  }

  const record = await loadPayment(reference);
  if (!record) {
    return json({ error: "Unknown payment reference.", code: "unknown_reference", unlocked: false }, 404);
  }

  if (normalizeAmount(fields.amount) !== normalizeAmount(record.amount)) {
    return json({ error: "Payment amount does not match the stored order.", code: "amount_mismatch", unlocked: false }, 409);
  }
  if (fields.currency && fields.currency.toUpperCase() !== record.currency) {
    return json({ error: "Payment currency does not match the stored order.", code: "currency_mismatch", unlocked: false }, 409);
  }

  if (record.status === "paid") {
    return json({ ok: true, reference, unlocked: true, idempotentDuplicate: true });
  }

  if (isPaidStatus(status)) {
    if (!integrationKey || !record.pollUrl || !isPaynowPollUrl(record.pollUrl)) {
      return json({ error: "Payment could not be verified with PayNow.", code: "poll_unverified", unlocked: false }, 409);
    }
    const polled = await pollPaynowStatus(record.pollUrl, integrationKey);
    if (!polled || !isPaidStatus(polled.status) || (polled.reference && polled.reference !== record.reference) || !polled.amount || normalizeAmount(polled.amount) !== normalizeAmount(record.amount)) {
      return json({ error: "PayNow poll verification failed.", code: "poll_unverified", unlocked: false }, 409);
    }
    try {
      await applyPaidMembership(record);
    } catch {
      return json({ error: "Payment could not be recorded atomically.", code: "payment_lock_unavailable", unlocked: false }, 503);
    }
    return json({ ok: true, reference, unlocked: true });
  }

  if (status === "cancelled" || status === "failed" || status === "disputed") {
    await withPaymentLock(record.reference, async () => {
      const current = (await loadPayment(record.reference)) ?? record;
      if (current.status === "paid") return;
      current.status = "failed";
      await savePayment(current);
    });
  }
  return json({ ok: true, reference, status, unlocked: false });
}

export async function paynowStatusRoute(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "Method not allowed", code: "method" }, 405);
  const user = await readCurrentUser(request);
  if (!user) return json({ error: "Sign in to check payment status.", code: "unauthorized" }, 401);
  const url = new URL(request.url);
  const reference = (url.searchParams.get("reference") || url.searchParams.get("order") || url.searchParams.get("orderid") || "").trim();
  let record = reference ? await loadPayment(reference) : await latestPaymentForUser(user.id);
  if (!record || record.userId !== user.id) {
    return json({ status: "failed", unlocked: false, paid: false, error: "Payment record not found." }, 404);
  }
  record = await settlePendingFromPoll(record);
  const refreshed = await readCurrentUser(request);
  return json({
    reference: record.reference,
    status: record.status,
    amount: record.amount,
    currency: record.currency,
    unlocked: record.status === "paid" && Boolean(refreshed?.unlocked),
    paid: record.status === "paid",
    source: "server_record",
  });
}
