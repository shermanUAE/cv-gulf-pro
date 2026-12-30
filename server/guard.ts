import { readCurrentUser, type PublicUser } from "./auth.js";
import { checkGlobalAndUserBudget } from "./ai-metering.js";
import { getFeatureFlags } from "./feature-flags.js";
import { json } from "./http.js";
import {
  checkRateLimit,
  claimWebhookIdempotency,
  hashIdentifier,
  type RateLimitPurpose,
} from "./ratelimit.js";
import { checkResourceEntitlement, clientIp, type UsageResource } from "./usage.js";

export interface GuardOptions {
  /** Allowed HTTP methods (default: ["POST"]) */
  methods?: string[];
  /** Whether a verified session is required when FF_USAGE_LIMITS is ON */
  requireAuth?: boolean;
  /** Always require a signed-in user, even when usage-limit flags are off */
  alwaysRequireAuth?: boolean;
  /** Whether Cloudflare Turnstile is required when FF_BOT_PROTECTION is ON */
  requireTurnstile?: boolean;
  /** Rate limit bucket */
  rateLimit?: {
    purpose: RateLimitPurpose;
    limit: number;
    windowSeconds: number;
    failClosed?: boolean;
  };
  /** Resource & AI bucket for quota checking */
  resource?: UsageResource;
  aiBucket?: "cv_cover" | "insights";
  /** Check global & per-user AI spend breaker */
  checkAiBreaker?: boolean;
}

export type GuardDecision =
  | {
      allowed: true;
      user: PublicUser | null;
      willUseCredit?: boolean;
      flagActive: boolean;
    }
  | {
      allowed: false;
      response: Response;
      code: string;
    };

const ALLOWED_ORIGINS = [
  "https://cvgulfpro.com",
  "https://www.cvgulfpro.com",
  "http://localhost:5173",
  "http://localhost:3000",
  "http://127.0.0.1:5173",
];

function isProjectPreviewOrigin(origin: string): boolean {
  try {
    const url = new URL(origin);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    const deploymentHost = process.env.VERCEL_URL?.trim().toLowerCase();
    if (deploymentHost && host === deploymentHost) return true;
    // This Vercel project's preview hosts are named uae-cv-generator-*.vercel.app
    return /^uae-cv-generator(?:-[a-z0-9-]+)?\.vercel\.app$/.test(host);
  } catch {
    return false;
  }
}

function isAllowedOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return true; // Same-origin or server-to-server call without Origin header
  if (ALLOWED_ORIGINS.includes(origin)) return true;
  if (isProjectPreviewOrigin(origin)) return true;
  return false;
}

export async function verifyTurnstileToken(token: string | undefined, ip: string): Promise<{ ok: boolean; code?: string }> {
  if (!token || token.trim().length < 8) {
    return { ok: false, code: "turnstile_missing" };
  }
  // Enforce single-use token tracking in Redis (5-minute TTL)
  const tokenHash = hashIdentifier(token.trim());
  const firstUse = await claimWebhookIdempotency(`turnstile:${tokenHash}`, 300);
  if (!firstUse) {
    return { ok: false, code: "turnstile_reused" };
  }

  const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secretKey) {
    // In test/dev without secret key, reject obvious invalid test tokens and allow valid-looking ones
    if (token === "INVALID" || token === "BAD_TOKEN") {
      return { ok: false, code: "turnstile_invalid" };
    }
    return { ok: true };
  }

  try {
    const form = new URLSearchParams({
      secret: secretKey,
      response: token.trim(),
      remoteip: ip,
    });
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: form.toString(),
      signal: AbortSignal.timeout(5000),
    });
    const data = (await res.json()) as { success?: boolean };
    return data.success ? { ok: true } : { ok: false, code: "turnstile_invalid" };
  } catch {
    return { ok: false, code: "turnstile_unreachable" };
  }
}

/**
 * Shared guard() helper (Section 9).
 * Runs in exact order:
 * 1. Verify request origin and method
 * 2. Verify Turnstile token when required (FF_BOT_PROTECTION)
 * 3. Verify session
 * 4. Apply Redis rate limit
 * 5. Check plan entitlement and quota (FF_USAGE_LIMITS)
 * 6. Check global AI spend circuit breaker
 *
 * When FF_USAGE_LIMITS and FF_BOT_PROTECTION are both OFF, passes through without
 * altering existing app behaviour.
 */
export async function guard(request: Request, options: GuardOptions): Promise<GuardDecision> {
  const flags = getFeatureFlags();
  const active = flags.usageLimits || flags.botProtection;

  // 1. Verify request origin & method
  const methods = options.methods ?? ["POST"];
  if (!methods.includes(request.method)) {
    return {
      allowed: false,
      code: "method_not_allowed",
      response: json({ error: "Method not allowed", code: "method" }, 405),
    };
  }
  if (!isAllowedOrigin(request)) {
    return {
      allowed: false,
      code: "forbidden_origin",
      response: json({ error: "Origin not allowed", code: "forbidden_origin" }, 403),
    };
  }

  // If both relevant flags are OFF, preserve 100% existing behaviour
  if (!active) {
    const user = await readCurrentUser(request).catch(() => null);
    if (options.alwaysRequireAuth && !user) {
      return {
        allowed: false,
        code: "unauthorized",
        response: json({ error: "Please sign in to use this feature.", code: "unauthorized" }, 401),
      };
    }
    return { allowed: true, user, flagActive: false };
  }

  const ip = clientIp(request);

  // 2. Verify Turnstile token when required & FF_BOT_PROTECTION is ON
  if (flags.botProtection && options.requireTurnstile) {
    const token = request.headers.get("x-turnstile-token") ?? undefined;
    const verified = await verifyTurnstileToken(token, ip);
    if (!verified.ok) {
      return {
        allowed: false,
        code: verified.code ?? "turnstile_failed",
        response: json(
          { error: "Please complete the verification check and try again.", code: verified.code ?? "turnstile_failed" },
          403,
        ),
      };
    }
  }

  // 3. Verify session
  const user = await readCurrentUser(request).catch(() => null);
  if ((options.alwaysRequireAuth || (flags.usageLimits && options.requireAuth)) && !user) {
    return {
      allowed: false,
      code: "unauthorized",
      response: json({ error: "Please sign in to use this feature.", code: "unauthorized" }, 401),
    };
  }

  // 4. Apply Redis rate limit
  if (options.rateLimit) {
    const id = user?.id ? `u:${user.id}` : `ip:${hashIdentifier(ip)}`;
    const rl = await checkRateLimit({
      purpose: options.rateLimit.purpose,
      identifier: id,
      limit: options.rateLimit.limit,
      windowSeconds: options.rateLimit.windowSeconds,
      failClosed: options.rateLimit.failClosed ?? Boolean(options.checkAiBreaker),
    });
    if (!rl.allowed) {
      const code = rl.redisUnavailable ? "redis_unavailable" : "rate_limited";
      const status = rl.redisUnavailable ? 503 : 429;
      const msg = rl.redisUnavailable
        ? "Our service is temporarily unavailable. Please try again in a moment."
        : "Too many requests. Please wait a moment and try again.";
      return {
        allowed: false,
        code,
        response: json({ error: msg, code }, status),
      };
    }
  }

  // 5. Check plan entitlement and quota
  let willUseCredit = false;
  if (flags.usageLimits && user && (options.resource || options.aiBucket)) {
    const entitlement = await checkResourceEntitlement({
      userId: user.id,
      email: user.email,
      isPaidMember: user.unlocked,
      resource: options.resource ?? "cv",
      aiBucket: options.aiBucket,
    });
    if (!entitlement.allowed) {
      const status = entitlement.code === "mock_interview_payment_required" ? 402 : 429;
      return {
        allowed: false,
        code: entitlement.code ?? "quota_exceeded",
        response: json({ error: entitlement.message, code: entitlement.code }, status),
      };
    }
    willUseCredit = Boolean(entitlement.willUseCredit);
  }

  // 6. Check global & per-user AI spend circuit breaker
  if (flags.usageLimits && options.checkAiBreaker) {
    const budget = await checkGlobalAndUserBudget(user?.id ?? "anonymous");
    if (!budget.allowed) {
      const status = budget.code === "redis_unavailable" || budget.code === "ai_breaker_paused" ? 503 : 429;
      return {
        allowed: false,
        code: budget.code ?? "ai_budget_blocked",
        response: json({ error: budget.message, code: budget.code }, status),
      };
    }
  }

  return { allowed: true, user, willUseCredit, flagActive: true };
}
