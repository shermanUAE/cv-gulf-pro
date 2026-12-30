import { z } from "zod";
import { readCurrentUser } from "./auth.js";
import { requireCronAuth } from "./cron-auth.js";
import { json } from "./http.js";
import { searchLiveJobs } from "./jobs.js";
import { platformStatus } from "./status.js";

const AlertInput = z.object({
  phone: z.string().trim().min(8).max(20),
  roles: z.string().trim().min(2).max(300),
  emirate: z.string().max(80).default("Dubai"),
  frequency: z.enum(["daily", "weekly"]).default("weekly"),
  active: z.boolean().default(true),
});

export type AlertRecord = z.infer<typeof AlertInput> & {
  phoneKey: string;
  userId: string;
  updatedAt: number;
  lastSentAt?: number;
  lastError?: string;
};

const TEMPLATE_LANGUAGE = "en";
const MAX_SEND_ATTEMPTS = 3;

/**
 * WhatsApp job alerts use the Meta WhatsApp Cloud API.
 * Required env: WHATSAPP_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID, WHATSAPP_TEMPLATE_NAME.
 * Optional: WHATSAPP_WEBHOOK_VERIFY_TOKEN, WHATSAPP_APP_SECRET, WHATSAPP_TEMPLATE_LANGUAGE.
 */
export async function whatsAppAlertRoute(request: Request) {
  if (request.method === "DELETE") return removeAlert(request);
  if (request.method === "GET") return readAlert(request);
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);

  const user = await readCurrentUser(request);
  if (!user) return json({ error: "Sign in to save a WhatsApp job alert.", code: "unauthorized" }, 401);
  if (!user.unlocked) {
    return json({ error: "WhatsApp job alerts are included with Lifetime Access.", code: "payment_required" }, 402);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Request body must be JSON.", code: "invalid" }, 400);
  }
  const parsed = AlertInput.safeParse(body);
  if (!parsed.success) return json({ error: "Check the WhatsApp number and target roles.", code: "invalid" }, 400);
  const phoneKey = normalisePhone(parsed.data.phone);
  if (!/^9715\d{8}$/.test(phoneKey)) {
    return json({ error: "Use a UAE mobile number, starting with +971.", code: "invalid" }, 400);
  }

  const record: AlertRecord = {
    ...parsed.data,
    phone: `+${phoneKey}`,
    phoneKey,
    userId: user.id,
    updatedAt: Date.now(),
  };
  const status = platformStatus();
  if (!status.whatsappConfigured) {
    return json({
      ...status,
      saved: false,
      mode: "coming_soon" as const,
      record,
      notice: "WhatsApp job alerts are coming soon. No message will be sent yet.",
    });
  }
  if (!status.storageConfigured) {
    return json({ error: "Alert storage is temporarily unavailable. Please try again shortly.", code: "storage_unavailable" }, 503);
  }

  const previous = await readRecord(phoneKey);
  if (previous && previous.userId && previous.userId !== user.id) {
    return json({ error: "That WhatsApp number is already saved on another account.", code: "conflict" }, 409);
  }
  await redis(["SET", `cvgulf:alert:${phoneKey}`, JSON.stringify(record)]);
  await redis(["SET", `cvgulf:alert-user:${user.id}`, phoneKey]);
  const index = await readIndex();
  if (!index.includes(phoneKey)) index.push(phoneKey);
  await redis(["SET", "cvgulf:alert-index", JSON.stringify(index)]);
  return json({
    ...status,
    saved: true,
    mode: "live" as const,
    record,
    notice: "Alert saved. Messages send only after the approved template is switched on.",
  });
}

async function readAlert(request: Request) {
  const user = await readCurrentUser(request);
  if (!user) return json({ error: "Sign in to view your WhatsApp job alert.", code: "unauthorized" }, 401);
  const status = platformStatus();
  if (!status.storageConfigured) return json({ ...status, record: null, mode: status.whatsappConfigured ? "live" : "coming_soon" });
  const phoneKey = await redis(["GET", `cvgulf:alert-user:${user.id}`]);
  if (typeof phoneKey !== "string" || !phoneKey) return json({ ...status, record: null });
  const record = await readRecord(phoneKey);
  if (!record || record.userId !== user.id) return json({ ...status, record: null });
  return json({ ...status, record, mode: status.whatsappConfigured ? "live" : "coming_soon" });
}

async function removeAlert(request: Request) {
  const user = await readCurrentUser(request);
  if (!user) return json({ error: "Sign in to remove a WhatsApp job alert.", code: "unauthorized" }, 401);
  let body: unknown = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const phone = z.object({ phone: z.string().min(8).max(20) }).safeParse(body);
  if (!phone.success) return json({ error: "Provide the WhatsApp number to remove.", code: "invalid" }, 400);
  const phoneKey = normalisePhone(phone.data.phone);
  const status = platformStatus();
  if (!status.storageConfigured) return json({ ...status, removed: false, mode: status.whatsappConfigured ? "live" : "coming_soon" });
  const existing = await readRecord(phoneKey);
  if (existing && existing.userId && existing.userId !== user.id) {
    return json({ error: "That WhatsApp alert belongs to another account.", code: "forbidden" }, 403);
  }
  await redis(["DEL", `cvgulf:alert:${phoneKey}`]);
  await redis(["DEL", `cvgulf:alert-user:${user.id}`]);
  const index = (await readIndex()).filter((item) => item !== phoneKey);
  await redis(["SET", "cvgulf:alert-index", JSON.stringify(index)]);
  return json({ ...status, removed: true, mode: status.whatsappConfigured ? "live" : "coming_soon" });
}

export async function whatsAppWebhookRoute(request: Request) {
  const verifyToken = process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN?.trim();
  if (request.method === "GET") {
    const url = new URL(request.url);
    const mode = url.searchParams.get("hub.mode");
    const token = url.searchParams.get("hub.verify_token");
    const challenge = url.searchParams.get("hub.challenge") ?? "";
    if (!verifyToken) return json({ error: "WhatsApp webhook is not configured.", code: "not_configured" }, 503);
    if (mode === "subscribe" && token === verifyToken) {
      return new Response(challenge, { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } });
    }
    return json({ error: "Webhook verification failed.", code: "unauthorized" }, 403);
  }
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);

  const raw = await request.text();
  const appSecret = process.env.WHATSAPP_APP_SECRET?.trim();
  const { isProductionRuntime } = await import("./secret.js");
  if (isProductionRuntime() && !appSecret) {
    return json({ error: "WhatsApp webhook is not configured.", code: "not_configured" }, 503);
  }
  if (appSecret || isProductionRuntime()) {
    if (!appSecret) {
      return json({ error: "WhatsApp webhook is not configured.", code: "not_configured" }, 503);
    }
    const signature = request.headers.get("x-hub-signature-256") ?? "";
    const { createHmac, timingSafeEqual } = await import("node:crypto");
    const expected = `sha256=${createHmac("sha256", appSecret).update(raw).digest("hex")}`;
    const left = Buffer.from(signature);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !timingSafeEqual(left, right)) {
      return json({ error: "Invalid webhook signature.", code: "invalid_signature" }, 403);
    }
  }

  try {
    const payload = JSON.parse(raw) as {
      entry?: Array<{ changes?: Array<{ value?: { messages?: Array<{ from?: string; text?: { body?: string } }> } }> }>;
    };
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        for (const message of change.value?.messages ?? []) {
          const text = message.text?.body?.trim().toUpperCase() ?? "";
          if (!message.from || (text !== "STOP" && text !== "UNSUBSCRIBE" && text !== "CANCEL")) continue;
          const phoneKey = normalisePhone(message.from);
          const existing = await readRecord(phoneKey);
          if (!existing) continue;
          await redis(["DEL", `cvgulf:alert:${phoneKey}`]);
          if (existing.userId) await redis(["DEL", `cvgulf:alert-user:${existing.userId}`]);
          const index = (await readIndex()).filter((item) => item !== phoneKey);
          await redis(["SET", "cvgulf:alert-index", JSON.stringify(index)]);
        }
      }
    }
  } catch {
    return json({ error: "Invalid webhook payload.", code: "invalid" }, 400);
  }
  return json({ ok: true });
}

export async function jobAlertsCronRoute(request: Request) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return json({ error: "Method not allowed", code: "method" }, 405);
  }
  const denied = requireCronAuth(request);
  if (denied) return denied;

  const status = platformStatus();
  if (!status.storageConfigured || !status.jobsConfigured || !status.whatsappConfigured) {
    return json({ ...status, sent: 0, checked: 0, failed: 0, mode: "coming_soon" as const });
  }
  const index = await readIndex();
  let sent = 0;
  let failed = 0;
  const weekday = new Date().getUTCDay();
  for (const phoneKey of index) {
    const alert = await readRecord(phoneKey);
    if (!alert?.active) continue;
    if (alert.frequency === "weekly" && weekday !== 1) continue;
    const query = alert.roles.split(",")[0]?.trim() || alert.roles;
    let found;
    try {
      found = await searchLiveJobs(query, alert.emirate, 3, "", { country: "UAE" });
    } catch {
      failed += 1;
      alert.lastError = "job_search_failed";
      await redis(["SET", `cvgulf:alert:${phoneKey}`, JSON.stringify(alert)]);
      continue;
    }
    if (found.mode !== "live" || found.jobs.length === 0) continue;
    const lines = found.jobs.map((job) => `${job.title} — ${job.applyUrl || job.url}`).join("\n");
    const ok = await sendTemplateWithRetry(alert.phone, alert.roles, lines);
    if (ok) {
      sent += 1;
      alert.lastSentAt = Date.now();
      delete alert.lastError;
    } else {
      failed += 1;
      alert.lastError = "send_failed";
    }
    await redis(["SET", `cvgulf:alert:${phoneKey}`, JSON.stringify(alert)]);
  }
  return json({ ...status, sent, failed, checked: index.length, mode: "live" as const });
}

async function sendTemplateWithRetry(to: string, roles: string, bodyText: string) {
  for (let attempt = 1; attempt <= MAX_SEND_ATTEMPTS; attempt += 1) {
    const ok = await sendTemplate(to, roles, bodyText);
    if (ok) return true;
    if (attempt < MAX_SEND_ATTEMPTS) {
      await new Promise((resolve) => setTimeout(resolve, 250 * attempt));
    }
  }
  return false;
}

async function sendTemplate(to: string, roles: string, bodyText: string) {
  const access = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
  const phoneId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
  const template = process.env.WHATSAPP_TEMPLATE_NAME?.trim();
  const language = process.env.WHATSAPP_TEMPLATE_LANGUAGE?.trim() || TEMPLATE_LANGUAGE;
  if (!access || !phoneId || !template) return false;
  try {
    const response = await fetch(`https://graph.facebook.com/v21.0/${phoneId}/messages`, {
      method: "POST",
      headers: { Authorization: `Bearer ${access}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: to.replace(/\D/g, ""),
        type: "template",
        template: {
          name: template,
          language: { code: language },
          components: [
            {
              type: "body",
              parameters: [
                { type: "text", text: roles.slice(0, 60) },
                { type: "text", text: bodyText.slice(0, 900) },
              ],
            },
          ],
        },
      }),
      signal: AbortSignal.timeout(10_000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

async function readRecord(phoneKey: string): Promise<AlertRecord | null> {
  const raw = await redis(["GET", `cvgulf:alert:${phoneKey}`]);
  if (typeof raw !== "string" || !raw) return null;
  try {
    return JSON.parse(raw) as AlertRecord;
  } catch {
    return null;
  }
}

async function readIndex() {
  const raw = await redis(["GET", "cvgulf:alert-index"]);
  if (typeof raw !== "string" || !raw) return [] as string[];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string") : [];
  } catch {
    return [];
  }
}

async function redis(command: string[]) {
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

function normalisePhone(value: string) {
  let digits = value.replace(/\D/g, "");
  if (digits.startsWith("00")) digits = digits.slice(2);
  if (digits.startsWith("0")) digits = `971${digits.slice(1)}`;
  if (digits.length === 9) digits = `971${digits}`;
  return digits;
}
