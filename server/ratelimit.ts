import { createHash } from "node:crypto";
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { getSigningSecret } from "./secret.js";

export type RateLimitPurpose =
  | "free_cover_letter"
  | "free_guide"
  | "anon_api"
  | "auth"
  | "ai_minute"
  | "ai_daily_cv_cover"
  | "ai_daily_insights"
  | "download"
  | "waitlist"
  | "global_ai_spend"
  | "webhook_idempotency"
  | "password_reset";

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  limit: number;
  resetAt: number;
  redisUnavailable?: boolean;
}

const ENV_NAME = process.env.VERCEL_ENV || process.env.NODE_ENV || "dev";

export function namespacedKey(purpose: string, id: string): string {
  return `cvgp:${ENV_NAME}:${purpose}:${id}`;
}

export function hashIdentifier(raw: string): string {
  const salt = getSigningSecret();
  return createHash("sha256").update(`${salt}:${raw}`).digest("hex").slice(0, 32);
}

/** Current UAE calendar date string (YYYY-MM-DD in UTC+4) for midnight UAE reset */
export function uaeDateKey(now = new Date()): string {
  const uaeMs = now.getTime() + 4 * 60 * 60 * 1000;
  return new Date(uaeMs).toISOString().slice(0, 10);
}

// Local in-memory store used for local dev / unit tests when Upstash isn't configured
interface MemBucket {
  count: number;
  expiresAt: number;
}
const memCounters = new Map<string, MemBucket>();
const memKv = new Map<string, { value: string; expiresAt: number | null }>();
let forceRedisOutageForTests = false;

export function setRedisOutageForTests(down: boolean) {
  forceRedisOutageForTests = down;
}

export function resetRateLimitMemoryForTests() {
  memCounters.clear();
  memKv.clear();
  forceRedisOutageForTests = false;
}

function getRedisClient(): Redis | null {
  if (forceRedisOutageForTests) return null;
  const url = process.env.UPSTASH_REDIS_REST_URL?.trim();
  const token = process.env.UPSTASH_REDIS_REST_TOKEN?.trim();
  if (!url || !token) return null;
  return new Redis({ url, token });
}

export function isRedisConfigured(): boolean {
  if (forceRedisOutageForTests) return true; // Simulate configured-but-down outage
  return Boolean(process.env.UPSTASH_REDIS_REST_URL?.trim() && process.env.UPSTASH_REDIS_REST_TOKEN?.trim());
}

const limiterCache = new Map<string, Ratelimit>();

function getUpstashLimiter(redis: Redis, purpose: RateLimitPurpose, limit: number, windowSeconds: number): Ratelimit {
  const cacheKey = `${purpose}:${limit}:${windowSeconds}`;
  const existing = limiterCache.get(cacheKey);
  if (existing) return existing;
  const limiter = new Ratelimit({
    redis,
    limiter: Ratelimit.slidingWindow(limit, `${windowSeconds} s`),
    prefix: `cvgp:${ENV_NAME}:${purpose}`,
    analytics: false,
  });
  limiterCache.set(cacheKey, limiter);
  return limiter;
}

function checkMemLimit(key: string, limit: number, windowSeconds: number): RateLimitResult {
  const now = Date.now();
  const existing = memCounters.get(key);
  if (!existing || existing.expiresAt <= now) {
    const expiresAt = now + windowSeconds * 1000;
    memCounters.set(key, { count: 1, expiresAt });
    return { allowed: true, remaining: Math.max(0, limit - 1), limit, resetAt: expiresAt };
  }
  if (existing.count >= limit) {
    return { allowed: false, remaining: 0, limit, resetAt: existing.expiresAt };
  }
  existing.count += 1;
  return { allowed: true, remaining: Math.max(0, limit - existing.count), limit, resetAt: existing.expiresAt };
}

export async function checkRateLimit(input: {
  purpose: RateLimitPurpose;
  identifier: string;
  limit: number;
  windowSeconds: number;
  failClosed?: boolean;
}): Promise<RateLimitResult> {
  const { purpose, identifier, limit, windowSeconds, failClosed = false } = input;
  const key = namespacedKey(purpose, identifier);

  if (forceRedisOutageForTests) {
    if (failClosed) {
      return { allowed: false, remaining: 0, limit, resetAt: Date.now() + 60_000, redisUnavailable: true };
    }
    return { allowed: true, remaining: limit, limit, resetAt: Date.now() + windowSeconds * 1000, redisUnavailable: true };
  }

  const redis = getRedisClient();
  if (redis) {
    try {
      const limiter = getUpstashLimiter(redis, purpose, limit, windowSeconds);
      const res = await limiter.limit(identifier);
      return {
        allowed: res.success,
        remaining: res.remaining,
        limit: res.limit,
        resetAt: res.reset,
      };
    } catch (err) {
      console.error("[ratelimit] Redis error:", { purpose, message: err instanceof Error ? err.message : "unknown" });
      if (failClosed) {
        return { allowed: false, remaining: 0, limit, resetAt: Date.now() + 60_000, redisUnavailable: true };
      }
      return { allowed: true, remaining: limit, limit, resetAt: Date.now() + windowSeconds * 1000, redisUnavailable: true };
    }
  }

  return checkMemLimit(key, limit, windowSeconds);
}

/** Persistent one-time tracker (e.g. anonymous free cover letter / free guide by cookie + IP hash + device hash) */
export async function checkAndSetPersistentSignals(
  purpose: "free_cover_letter" | "free_guide",
  signals: string[],
  commit: boolean,
  failClosed = true,
): Promise<{ allowed: boolean; redisUnavailable?: boolean }> {
  const cleanSignals = signals.filter(Boolean);
  if (cleanSignals.length === 0) return { allowed: false };
  const keys = cleanSignals.map((s) => namespacedKey(purpose, s));

  if (forceRedisOutageForTests) {
    return { allowed: !failClosed, redisUnavailable: true };
  }

  const redis = getRedisClient();
  if (redis) {
    try {
      const values = await redis.mget<string[]>(...keys);
      if (values.some((v) => v !== null && v !== undefined)) {
        return { allowed: false };
      }
      if (commit) {
        const pipe = redis.pipeline();
        for (const k of keys) pipe.set(k, "1");
        await pipe.exec();
      }
      return { allowed: true };
    } catch (err) {
      console.error("[ratelimit] Persistent signal Redis error:", { purpose, message: err instanceof Error ? err.message : "unknown" });
      return { allowed: !failClosed, redisUnavailable: true };
    }
  }

  for (const k of keys) {
    if (memKv.has(k)) return { allowed: false };
  }
  if (commit) {
    for (const k of keys) memKv.set(k, { value: "1", expiresAt: null });
  }
  return { allowed: true };
}

/** Webhook idempotency: SET NX with 48-hour TTL */
export async function claimWebhookIdempotency(eventId: string, ttlSeconds = 48 * 60 * 60): Promise<boolean> {
  const key = namespacedKey("webhook_idempotency", eventId);
  if (forceRedisOutageForTests) return false;

  const redis = getRedisClient();
  if (redis) {
    try {
      const res = await redis.set(key, "1", { nx: true, ex: ttlSeconds });
      return res === "OK";
    } catch {
      return false;
    }
  }
  const now = Date.now();
  const existing = memKv.get(key);
  if (existing && (!existing.expiresAt || existing.expiresAt > now)) return false;
  memKv.set(key, { value: "1", expiresAt: now + ttlSeconds * 1000 });
  return true;
}

/** Daily counter with 26-hour TTL (for UAE midnight reset) */
export async function getDailyCounter(purpose: string, id: string): Promise<number> {
  const key = namespacedKey(purpose, `${id}:${uaeDateKey()}`);
  if (forceRedisOutageForTests) throw new Error("redis_unavailable");
  const redis = getRedisClient();
  if (redis) {
    const val = await redis.get<number>(key);
    return Number(val ?? 0);
  }
  const now = Date.now();
  const item = memKv.get(key);
  if (!item || (item.expiresAt && item.expiresAt <= now)) return 0;
  return Number(item.value || 0);
}

export async function incrementDailyCounter(purpose: string, id: string, amount = 1, ttlSeconds = 26 * 60 * 60): Promise<number> {
  const key = namespacedKey(purpose, `${id}:${uaeDateKey()}`);
  if (forceRedisOutageForTests) throw new Error("redis_unavailable");
  const redis = getRedisClient();
  if (redis) {
    const pipe = redis.pipeline();
    pipe.incrbyfloat(key, amount);
    pipe.expire(key, ttlSeconds);
    const [next] = await pipe.exec<[number, number]>();
    return Number(next ?? amount);
  }
  const now = Date.now();
  const existing = memKv.get(key);
  const current = existing && (!existing.expiresAt || existing.expiresAt > now) ? Number(existing.value || 0) : 0;
  const next = current + amount;
  memKv.set(key, { value: String(next), expiresAt: now + ttlSeconds * 1000 });
  return next;
}

export async function redisGetJson<T>(subkey: string): Promise<T | null> {
  const key = namespacedKey("kv", subkey);
  if (forceRedisOutageForTests) return null;
  const redis = getRedisClient();
  if (redis) {
    const raw = await redis.get<T | string>(key);
    if (raw === null || raw === undefined) return null;
    if (typeof raw === "string") {
      try {
        return JSON.parse(raw) as T;
      } catch {
        return null;
      }
    }
    return raw as T;
  }
  const now = Date.now();
  const item = memKv.get(key);
  if (!item || (item.expiresAt && item.expiresAt <= now)) return null;
  try {
    return JSON.parse(item.value) as T;
  } catch {
    return null;
  }
}

export async function redisSetJson(subkey: string, value: unknown, ttlSeconds?: number): Promise<void> {
  const key = namespacedKey("kv", subkey);
  if (forceRedisOutageForTests) return;
  const serialized = JSON.stringify(value);
  const redis = getRedisClient();
  if (redis) {
    if (ttlSeconds) {
      await redis.set(key, serialized, { ex: ttlSeconds });
    } else {
      await redis.set(key, serialized);
    }
    return;
  }
  memKv.set(key, { value: serialized, expiresAt: ttlSeconds ? Date.now() + ttlSeconds * 1000 : null });
}
