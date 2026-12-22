import { randomBytes } from "node:crypto";
import { z } from "zod";
import { getFeatureFlags } from "./feature-flags.js";
import { verifyTurnstileToken } from "./guard.js";
import { json } from "./http.js";
import { checkRateLimit, hashIdentifier, redisGetJson, redisSetJson } from "./ratelimit.js";
import { clientIp } from "./usage.js";

export interface PlatinumWaitlistEntry {
  id: string;
  name: string;
  email: string;
  phone: string;
  locationStatus: "inside_uae" | "outside_uae";
  interests: string[];
  consent: boolean;
  confirmed: boolean;
  confirmToken: string;
  source: string;
  ipHash: string;
  createdAt: string;
}

const WAITLIST_KEY = "platinum_waitlist:entries";

const DISPOSABLE_DOMAINS = new Set([
  "mailinator.com",
  "guerrillamail.com",
  "tempmail.com",
  "temp-mail.org",
  "10minutemail.com",
  "yopmail.com",
  "trashmail.com",
  "throwawaymail.com",
  "sharklasers.com",
  "getnada.com",
  "dispostable.com",
  "fakeinbox.com",
  "maildrop.cc",
]);

export function isDisposableEmail(email: string): boolean {
  const domain = email.split("@")[1]?.trim().toLowerCase() ?? "";
  return DISPOSABLE_DOMAINS.has(domain);
}

const ALLOWED_INTERESTS = ["real_estate", "legal_cover", "banking", "documents", "concierge", "discounts"] as const;

const WaitlistSchema = z
  .object({
    name: z.string().trim().min(2).max(120),
    email: z.string().trim().email().max(180),
    phone: z.string().trim().min(7).max(30).regex(/^\+?[0-9\s()-]{7,25}$/, "Please include your country code."),
    locationStatus: z.enum(["inside_uae", "outside_uae"]),
    interests: z.array(z.enum(ALLOWED_INTERESTS)).min(1).max(6),
    consent: z.literal(true),
    source: z.string().trim().max(60).optional(),
    turnstileToken: z.string().optional(),
    // Honeypot field — must remain empty
    website: z.string().max(200).optional(),
  })
  .strict();

let localEntries: PlatinumWaitlistEntry[] = [];

export async function listWaitlistEntries(): Promise<PlatinumWaitlistEntry[]> {
  const remote = await redisGetJson<PlatinumWaitlistEntry[]>(WAITLIST_KEY).catch(() => null);
  if (remote && remote.length >= localEntries.length) localEntries = remote;
  return localEntries;
}

async function saveWaitlistEntries(entries: PlatinumWaitlistEntry[]) {
  localEntries = entries;
  await redisSetJson(WAITLIST_KEY, entries).catch(() => undefined);
}

async function sendDoubleOptInEmail(entry: PlatinumWaitlistEntry, origin: string) {
  const resendKey = process.env.RESEND_API_KEY?.trim();
  if (!resendKey) return;
  const confirmUrl = `${origin}/api/platinum/confirm?token=${encodeURIComponent(entry.confirmToken)}`;
  await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: process.env.RESEND_FROM_EMAIL?.trim() || "support@cvgulfpro.com",
      to: [entry.email],
      subject: "Confirm your CV Gulf Pro Platinum waiting list place",
      text: `Hi ${entry.name},\n\nPlease confirm your email address to complete your CV Gulf Pro Platinum founding cohort waiting list registration:\n${confirmUrl}\n\nJoining the waiting list is an expression of interest only, with no obligation and no payment required.\n\nCV Gulf Pro`,
    }),
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined);
}

/** Route: POST /api/platinum/waitlist */
export async function platinumWaitlistRoute(request: Request): Promise<Response> {
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);
  const flags = getFeatureFlags();
  if (!flags.platinumWaitlist) {
    return json({ error: "Not found", code: "not_found" }, 404);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Invalid JSON body", code: "invalid_json" }, 400);
  }

  // Silent honeypot rejection (Section 10.4)
  if (body && typeof body === "object" && typeof (body as Record<string, unknown>).website === "string" && ((body as Record<string, unknown>).website as string).trim().length > 0) {
    return json({ ok: true, message: "Thank you. Please check your inbox to confirm your place." });
  }

  const parsed = WaitlistSchema.safeParse(body);
  if (!parsed.success) {
    return json({ error: "Please check all required fields and try again.", code: "validation_error" }, 400);
  }

  const ip = clientIp(request);
  const ipHash = hashIdentifier(ip);

  // Turnstile verification when FF_BOT_PROTECTION is ON
  if (flags.botProtection) {
    const token = parsed.data.turnstileToken || request.headers.get("x-turnstile-token") || undefined;
    const verified = await verifyTurnstileToken(token, ip);
    if (!verified.ok) {
      return json({ error: "Please complete the verification check and try again.", code: verified.code }, 403);
    }
  }

  // Rate limit: 3 submissions per IP per hour (Section 8)
  const rl = await checkRateLimit({
    purpose: "waitlist",
    identifier: ipHash,
    limit: 3,
    windowSeconds: 3600,
    failClosed: false,
  });
  if (!rl.allowed) {
    return json({ error: "Too many submissions from this network. Please try again later.", code: "rate_limited" }, 429);
  }

  const email = parsed.data.email.toLowerCase();
  if (isDisposableEmail(email)) {
    return json({ error: "Please use a permanent personal or work email address.", code: "disposable_email" }, 400);
  }

  const entries = await listWaitlistEntries();
  if (entries.some((e) => e.email === email)) {
    return json({
      ok: true,
      alreadyRegistered: true,
      message: "You are already on the Platinum waiting list. Please check your inbox for your confirmation link.",
    });
  }

  const entry: PlatinumWaitlistEntry = {
    id: crypto.randomUUID(),
    name: parsed.data.name,
    email,
    phone: parsed.data.phone,
    locationStatus: parsed.data.locationStatus,
    interests: parsed.data.interests,
    consent: true,
    confirmed: false,
    confirmToken: randomBytes(20).toString("hex"),
    source: parsed.data.source || "web",
    ipHash,
    createdAt: new Date().toISOString(),
  };

  entries.push(entry);
  await saveWaitlistEntries(entries);

  const origin = new URL(request.url).origin;
  await sendDoubleOptInEmail(entry, origin);

  const showRoundedPosition = process.env.PLATINUM_SHOW_POSITION === "true";
  const roundedPosition = Math.max(10, Math.ceil(entries.length / 10) * 10);

  return json({
    ok: true,
    confirmationRequired: true,
    roundedPosition: showRoundedPosition ? roundedPosition : undefined,
    message: "You are on the Platinum waiting list. Please check your email to confirm your address.",
  });
}

/** Route: GET /api/platinum/confirm?token=... */
export async function platinumConfirmRoute(request: Request): Promise<Response> {
  if (request.method !== "GET") return json({ error: "Method not allowed", code: "method" }, 405);
  const token = new URL(request.url).searchParams.get("token")?.trim();
  if (!token) return json({ error: "Confirmation token missing", code: "validation_error" }, 400);

  const entries = await listWaitlistEntries();
  const entry = entries.find((e) => e.confirmToken === token);
  if (!entry) return json({ error: "Invalid or expired confirmation link", code: "not_found" }, 404);

  entry.confirmed = true;
  await saveWaitlistEntries(entries);
  return json({ ok: true, confirmed: true, message: "Your Platinum waiting list email is confirmed." });
}

export function resetWaitlistForTests() {
  localEntries = [];
}
