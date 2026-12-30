import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { sendTransactionalEmail } from "./email.js";
import { json } from "./http.js";
import { platformStatus } from "./status.js";
import { getSigningSecret, isProductionRuntime, SigningSecretError } from "./secret.js";
import { checkRateLimit, hashIdentifier } from "./ratelimit.js";

const SESSION = "cvgulf_session";
const ACCOUNT = "cvgulf_account";
const MONTH = 60 * 60 * 24 * 30;

export type Account = {
  id: string;
  email: string;
  name: string;
  salt: string;
  passwordHash: string;
  unlocked: boolean;
  emailVerified: boolean;
  paymentReference?: string;
  sessionVersion?: number;
  locale?: "en" | "ar";
};

export type PublicUser = { id: string; email: string; name: string; unlocked: boolean; emailVerified: boolean };

const memory = new Map<string, Account>();
const memoryById = new Map<string, Account>();
const verifyTokens = new Map<string, { accountId: string; email: string; expiresAt: number }>();
const resetTokens = new Map<string, { accountId: string; email: string; expiresAt: number }>();
const VERIFY_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 30 * 60 * 1000;
let lastIssuedResetToken: string | null = null;

const SignupInput = z.object({
  name: z.string().trim().min(2).max(80),
  email: z.string().trim().email().max(160),
  password: z.string().min(8).max(72),
  locale: z.enum(["en", "ar"]).optional(),
});

function parseLocale(value: unknown): "en" | "ar" {
  return value === "ar" ? "ar" : "en";
}

function localeFromBody(raw: unknown, fallback: "en" | "ar" = "en"): "en" | "ar" {
  if (raw && typeof raw === "object" && "locale" in raw) return parseLocale((raw as { locale?: unknown }).locale);
  return fallback;
}

const LoginInput = z.object({
  email: z.string().trim().email().max(160),
  password: z.string().min(1).max(72),
});

const ACCOUNT_STORE_USER_MESSAGE = "Account service is temporarily unavailable. Please try again shortly.";

export class AccountStoreError extends Error {
  readonly code = "account_store_unavailable";
  readonly internalMessage: string;
  constructor(internalMessage = "Account storage is unavailable.") {
    super(ACCOUNT_STORE_USER_MESSAGE);
    this.name = "AccountStoreError";
    this.internalMessage = internalMessage;
  }
}

function sign(payload: object) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = createHmac("sha256", getSigningSecret()).update(body).digest("base64url");
  return `${body}.${mac}`;
}

function readSigned<T>(token: string | undefined): T | null {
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
  const left = Buffer.from(mac);
  const right = Buffer.from(expected);
  if (left.length !== right.length || !timingSafeEqual(left, right)) return null;
  try {
    return JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as T;
  } catch {
    return null;
  }
}

function cookiesOf(request: Request) {
  const header = request.headers.get("cookie") ?? "";
  const out = new Map<string, string>();
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (!name || rest.length === 0) continue;
    out.set(name, decodeURIComponent(rest.join("=")));
  }
  return out;
}

function hashPassword(password: string, salt = randomBytes(16).toString("base64url")) {
  return { salt, passwordHash: scryptSync(password, salt, 32).toString("base64url") };
}

function passwordMatches(password: string, account: Account) {
  const next = scryptSync(password, account.salt, 32);
  const prev = Buffer.from(account.passwordHash, "base64url");
  return next.length === prev.length && timingSafeEqual(next, prev);
}

function publicUser(account: Account): PublicUser {
  return {
    id: account.id,
    email: account.email,
    name: account.name,
    unlocked: Boolean(account.emailVerified && account.unlocked),
    emailVerified: Boolean(account.emailVerified),
  };
}

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

async function issueVerificationToken(account: Account, origin: string, locale: "en" | "ar" = account.locale ?? "en") {
  const token = randomBytes(24).toString("base64url");
  const record = { accountId: account.id, email: account.email, expiresAt: Date.now() + VERIFY_TTL_MS };
  verifyTokens.set(hashToken(token), record);
  if (platformStatus().storageConfigured) {
    await redis(["SET", `cvgulf:verify:${hashToken(token)}`, JSON.stringify(record), "EX", Math.ceil(VERIFY_TTL_MS / 1000)]);
  }
  const link = `${origin}/api/auth/verify?token=${encodeURIComponent(token)}`;
  const delivery = await sendTransactionalEmail({
    to: account.email,
    subject: locale === "ar" ? "أكّد بريدك الإلكتروني في سي في جلف برو" : "Verify your CV Gulf Pro email",
    text:
      locale === "ar"
        ? `أكّد هذا البريد لاستخدام الدفع والعضوية في سي في جلف برو.\n\n${link}\n\nينتهي هذا الرابط خلال ٢٤ ساعة ويمكن استخدامه مرة واحدة.`
        : `Confirm this email address to use checkout and membership on CV Gulf Pro.\n\n${link}\n\nThis link expires in 24 hours and can be used once.`,
  });
  return { token, sent: delivery.sent, reason: delivery.reason };
}

function verificationEmailMessage(sent: boolean) {
  return sent
    ? "Check your email for a verification link. Checkout stays locked until the email is verified."
    : "Your account is ready, but the verification email could not be sent. Use Resend verification email, or contact support@cvgulfpro.com.";
}

function redirectTo(location: string, extraHeaders?: Headers) {
  const headers = extraHeaders ?? new Headers();
  headers.set("location", location);
  headers.set("cache-control", "no-store");
  return new Response(null, { status: 302, headers });
}

function wantsHtml(request: Request) {
  const accept = request.headers.get("accept") ?? "";
  return request.method === "GET" && accept.includes("text/html");
}

export function peekVerificationTokenForTests(email: string): string | null {
  void email;
  return lastIssuedVerifyToken;
}

let lastIssuedVerifyToken: string | null = null;

function cookiePair(name: string, value: string, request: Request, maxAge: number) {
  const secure = new URL(request.url).protocol === "https:";
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

function redisRequired(): boolean {
  return isProductionRuntime();
}

function authFailure(error: unknown): Response | null {
  if (error instanceof SigningSecretError) {
    return json({ error: error.message, code: error.code }, 503);
  }
  if (error instanceof AccountStoreError) {
    console.error("[auth] account store unavailable:", error.internalMessage);
    return json({ error: error.message, code: error.code }, 503);
  }
  return null;
}

function authResponse(request: Request, account: Account | null, status: number, body: unknown, clearSession = false) {
  const headers = new Headers({ "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  headers.append("set-cookie", cookiePair(ACCOUNT, "", request, 0));
  if (clearSession) headers.append("set-cookie", cookiePair(SESSION, "", request, 0));
  if (account) {
    const exp = Date.now() + MONTH * 1000;
    headers.append("set-cookie", cookiePair(SESSION, sign({ ...publicUser(account), sessionVersion: account.sessionVersion ?? 0, exp }), request, MONTH));
  }
  return new Response(JSON.stringify(body), { status, headers });
}

async function redis(command: (string | number)[]): Promise<{ ok: true; result: unknown } | { ok: false }> {
  const url = process.env.UPSTASH_REDIS_REST_URL?.replace(/\/$/, "");
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  if (!url || !token) return { ok: false };
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify(command),
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return { ok: false };
    const payload = (await response.json()) as { result?: unknown };
    return { ok: true, result: payload.result ?? null };
  } catch {
    return { ok: false };
  }
}

function accountKey(email: string) {
  return `cvgulf:user:${email}`;
}

function localeKey(email: string) {
  return `cvgulf:user:locale:${email}`;
}

async function readAccountLocale(email: string): Promise<"en" | "ar" | null> {
  if (!platformStatus().storageConfigured) return null;
  const reply = await redis(["GET", localeKey(email)]);
  if (!reply.ok) return null;
  return reply.result === "ar" || reply.result === "en" ? reply.result : null;
}

export async function saveAccountLocale(email: string, locale: "en" | "ar") {
  const local = memory.get(email);
  if (local) local.locale = locale;
  const byId = local ? memoryById.get(local.id) : undefined;
  if (byId) byId.locale = locale;
  if (platformStatus().storageConfigured) {
    await redis(["SET", localeKey(email), locale]);
  }
}

function assertAccountStore() {
  if (redisRequired() && !platformStatus().storageConfigured) {
    throw new AccountStoreError("Account storage requires Redis in production.");
  }
}

async function readStored(email: string) {
  assertAccountStore();
  if (!redisRequired()) {
    const local = memory.get(email);
    if (local) {
      const storedLocale = await readAccountLocale(email);
      if (storedLocale) local.locale = storedLocale;
      return local;
    }
  }
  if (platformStatus().storageConfigured) {
    const reply = await redis(["GET", accountKey(email)]);
    if (!reply.ok) {
      if (redisRequired()) throw new AccountStoreError("Account storage is unavailable. Please try again shortly.");
      return memory.get(email) ?? null;
    }
    const raw = reply.result;
    if (typeof raw !== "string" || !raw) return redisRequired() ? null : memory.get(email) ?? null;
    try {
      const account = JSON.parse(raw) as Account;
      if (account.email) {
        if (account.emailVerified === undefined) account.emailVerified = false;
        const storedLocale = await readAccountLocale(account.email);
        if (storedLocale) account.locale = storedLocale;
        memory.set(account.email, account);
        memoryById.set(account.id, account);
      }
      return account;
    } catch {
      return null;
    }
  }
  return memory.get(email) ?? null;
}

async function saveStored(account: Account) {
  assertAccountStore();
  if (platformStatus().storageConfigured) {
    const saved = await redis(["SET", accountKey(account.email), JSON.stringify(account)]);
    if (!saved.ok) {
      if (redisRequired()) throw new AccountStoreError("Account storage is unavailable. Please try again shortly.");
    }
  } else if (redisRequired()) {
    throw new AccountStoreError("Account storage requires Redis in production.");
  }
  if (!redisRequired() || platformStatus().storageConfigured) {
    memory.set(account.email, account);
    memoryById.set(account.id, account);
  }
  if (platformStatus().storageConfigured) {
    await redis(["SET", `cvgulf:account:${account.id}`, JSON.stringify(account)]);
  }
}

/**
 * Called ONLY by a verified server-side payment webhook (e.g. PayNow Paid callback)
 * to permanently mark a user's account as Lifetime Access unlocked.
 */
export async function markAccountUnlockedById(accountId: string, paymentReference: string): Promise<boolean> {
  const existing = memoryById.get(accountId) ?? (await readStoredById(accountId));
  if (existing) {
    existing.unlocked = true;
    existing.paymentReference = paymentReference;
    await saveStored(existing);
    if (platformStatus().storageConfigured) {
      await redis(["SET", `cvgulf:entitlement:id:${accountId}`, JSON.stringify({ unlocked: true, paymentReference, unlockedAt: Date.now() })]);
    }
    return true;
  }
  if (platformStatus().storageConfigured) {
    const saved = await redis(["SET", `cvgulf:entitlement:id:${accountId}`, JSON.stringify({ unlocked: true, paymentReference, unlockedAt: Date.now() })]);
    if (!saved.ok && redisRequired()) throw new AccountStoreError("Account storage is unavailable. Please try again shortly.");
  } else if (redisRequired()) {
    throw new AccountStoreError("Account storage requires Redis in production.");
  } else {
    pendingEntitlements.set(accountId, { unlocked: true, paymentReference });
  }
  return true;
}

const pendingEntitlements = new Map<string, { unlocked: boolean; paymentReference: string }>();
const pendingEmailEntitlements = new Map<string, { unlocked: boolean; paymentReference: string }>();

export async function markAccountUnlockedByEmail(email: string, paymentReference: string): Promise<boolean> {
  const normalized = email.trim().toLowerCase();
  const existing = await readStored(normalized);
  if (existing) {
    return markAccountUnlockedById(existing.id, paymentReference);
  }
  pendingEmailEntitlements.set(normalized, { unlocked: true, paymentReference });
  if (platformStatus().storageConfigured) {
    const saved = await redis(["SET", `cvgulf:entitlement:${normalized}`, JSON.stringify({ unlocked: true, paymentReference, unlockedAt: Date.now() })]);
    if (!saved.ok && redisRequired()) throw new AccountStoreError("Account storage is unavailable. Please try again shortly.");
  } else if (redisRequired()) {
    throw new AccountStoreError("Account storage requires Redis in production.");
  }
  return true;
}

async function readStoredById(accountId: string) {
  const local = memoryById.get(accountId);
  if (local && !isProductionRuntime()) return local;
  if (platformStatus().storageConfigured) {
    const reply = await redis(["GET", `cvgulf:account:${accountId}`]);
    if (!reply.ok) {
      if (redisRequired()) throw new AccountStoreError("Account storage is unavailable. Please try again shortly.");
      return local ?? null;
    }
    if (typeof reply.result === "string" && reply.result) {
      try {
        const account = JSON.parse(reply.result) as Account;
        const storedLocale = await readAccountLocale(account.email);
        if (storedLocale) account.locale = storedLocale;
        memory.set(account.email, account);
        memoryById.set(account.id, account);
        return account;
      } catch {
        return null;
      }
    }
  }
  return local ?? null;
}

export async function hasVerifiedEntitlement(email: string, accountId?: string): Promise<boolean> {
  const normalized = email.trim().toLowerCase();
  const stored = accountId ? (await readStoredById(accountId)) ?? (await readStored(normalized)) : await readStored(normalized);
  if (stored && !stored.emailVerified) return false;
  if (stored?.unlocked) return true;
  if (accountId && pendingEntitlements.get(accountId)?.unlocked) return Boolean(stored?.emailVerified);
  if (stored?.emailVerified && pendingEmailEntitlements.get(normalized)?.unlocked) return true;
  if (platformStatus().storageConfigured) {
    const reply = await redis(["GET", `cvgulf:entitlement:${normalized}`]);
    if (!reply.ok && redisRequired()) throw new AccountStoreError("Account storage is unavailable. Please try again shortly.");
    const raw = reply.ok ? reply.result : null;
    if (typeof raw === "string" && raw) {
      try {
        const parsed = JSON.parse(raw) as { unlocked?: boolean };
        if (parsed.unlocked) return true;
      } catch {
        // ignore
      }
    }
  }
  return false;
}

export function readSessionUser(request: Request) {
  return sessionUser(request);
}

/** Signed-in user with the stored lifetime flag, matching GET /api/auth/me. */
export async function readCurrentUser(request: Request): Promise<PublicUser | null> {
  const session = sessionUser(request);
  if (!session) return null;
  const stored = await readAccount(request, session.email);
  if (stored && (session.sessionVersion ?? 0) !== (stored.sessionVersion ?? 0)) return null;
  const entitled = stored?.emailVerified ? await hasVerifiedEntitlement(session.email, stored.id) : false;
  return stored
    ? { ...publicUser(stored), unlocked: Boolean(stored.emailVerified && (stored.unlocked || entitled)) }
    : { ...session, unlocked: false, emailVerified: Boolean(session.emailVerified) };
}

function sessionUser(request: Request): (PublicUser & { sessionVersion?: number }) | null {
  const token = cookiesOf(request).get(SESSION);
  const session = readSigned<PublicUser & { exp?: number; sessionVersion?: number }>(token);
  if (!session?.email || !session.exp || session.exp < Date.now()) return null;
  return { id: session.id, email: session.email, name: session.name, unlocked: Boolean(session.unlocked), emailVerified: Boolean((session as PublicUser).emailVerified), sessionVersion: session.sessionVersion ?? 0 };
}

async function readAccount(request: Request, email: string) {
  void request;
  return readStored(email);
}

async function bodyOf(request: Request) {
  try {
    return await request.json();
  } catch {
    return null;
  }
}

export function resetAuthStoreForTests() {
  memory.clear();
  memoryById.clear();
  verifyTokens.clear();
  pendingEntitlements.clear();
  pendingEmailEntitlements.clear();
  lastIssuedVerifyToken = null;
  resetTokens.clear();
  lastIssuedResetToken = null;
}

export function peekResetTokenForTests(): string | null {
  return lastIssuedResetToken;
}

export async function expireResetTokenForTests(token: string) {
  const record = resetTokens.get(hashToken(token));
  if (record) record.expiresAt = Date.now() - 1000;
}

export async function expireVerificationTokenForTests(token: string) {
  const hashed = hashToken(token);
  const record = verifyTokens.get(hashed);
  if (record) record.expiresAt = Date.now() - 1000;
}

export async function markEmailVerifiedForTests(email: string) {
  const account = await readStored(email.trim().toLowerCase());
  if (!account) return;
  account.emailVerified = true;
  const pending = pendingEmailEntitlements.get(account.email) || pendingEntitlements.get(account.id);
  if (pending?.unlocked) account.unlocked = true;
  await saveStored(account);
}

export async function authRoute(request: Request, action: "signup" | "login" | "logout" | "me" | "unlock" | "verify" | "resend-verification" | "forgot-password" | "reset-password") {
  try {
    getSigningSecret();
    return await authRouteInner(request, action);
  } catch (error) {
    const failed = authFailure(error);
    if (failed) return failed;
    throw error;
  }
}

async function consumeVerificationToken(token: string) {
  const hashed = hashToken(token);
  let record = verifyTokens.get(hashed) ?? null;
  if (!record && platformStatus().storageConfigured) {
    const reply = await redis(["GET", `cvgulf:verify:${hashed}`]);
    if (reply.ok && typeof reply.result === "string" && reply.result) {
      try {
        record = JSON.parse(reply.result) as { accountId: string; email: string; expiresAt: number };
      } catch {
        record = null;
      }
    }
  }
  if (!record) return null;
  verifyTokens.delete(hashed);
  if (platformStatus().storageConfigured) await redis(["DEL", `cvgulf:verify:${hashed}`]);
  if (record.expiresAt < Date.now()) return null;
  return record;
}

async function authRouteInner(request: Request, action: "signup" | "login" | "logout" | "me" | "unlock" | "verify" | "resend-verification" | "forgot-password" | "reset-password") {
  if (action === "verify") {
    if (request.method !== "GET" && request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);
    const url = new URL(request.url);
    let token = url.searchParams.get("token")?.trim() || "";
    if (!token && request.method === "POST") {
      const raw = await bodyOf(request);
      token = typeof raw === "object" && raw && "token" in raw ? String((raw as { token?: string }).token ?? "") : "";
    }
    if (!token) {
      if (wantsHtml(request)) return redirectTo("/login?verify=invalid");
      return json({ error: "Verification token is required.", code: "invalid" }, 400);
    }
    const record = await consumeVerificationToken(token);
    if (!record) {
      if (wantsHtml(request)) return redirectTo("/login?verify=invalid");
      return json({ error: "This verification link is invalid or has expired.", code: "invalid_token" }, 400);
    }
    const account = (await readStoredById(record.accountId)) ?? (await readStored(record.email));
    if (!account) {
      if (wantsHtml(request)) return redirectTo("/login?verify=invalid");
      return json({ error: "This verification link is invalid or has expired.", code: "invalid_token" }, 400);
    }
    account.emailVerified = true;
    const pending = pendingEmailEntitlements.get(account.email) || pendingEntitlements.get(account.id);
    if (pending?.unlocked) {
      account.unlocked = true;
      account.paymentReference = pending.paymentReference;
    }
    await saveStored(account);
    if (wantsHtml(request)) {
      const verified = authResponse(request, account, 200, { user: publicUser(account), verified: true });
      return redirectTo("/login?verified=1", new Headers(verified.headers));
    }
    return authResponse(request, account, 200, { user: publicUser(account), verified: true });
  }
  if (action === "me") {
    if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "Method not allowed", code: "method" }, 405);
    const session = sessionUser(request);
    if (!session) return json({ user: null });
    const stored = await readAccount(request, session.email);
    if (!stored || (session.sessionVersion ?? 0) !== (stored.sessionVersion ?? 0)) return json({ user: null });
    const entitled = stored?.emailVerified ? await hasVerifiedEntitlement(session.email, stored.id) : false;
    const user = stored
      ? { ...publicUser(stored), unlocked: Boolean(stored.emailVerified && (stored.unlocked || entitled)) }
      : { ...session, unlocked: false, emailVerified: Boolean(session.emailVerified) };
    return json({ user });
  }
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);
  if (action === "logout") return authResponse(request, null, 200, { user: null }, true);

  if (action === "forgot-password") {
    const raw = await bodyOf(request);
    const email = typeof raw === "object" && raw && "email" in raw ? String((raw as { email?: string }).email ?? "").trim().toLowerCase() : "";
    const ip = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || request.headers.get("x-real-ip")?.trim() || "127.0.0.1";
    const limited = await checkRateLimit({
      purpose: "password_reset",
      identifier: hashIdentifier(`${ip}:${email || "unknown"}`),
      limit: 5,
      windowSeconds: 15 * 60,
      failClosed: true,
    });
    const same = { ok: true, message: "If an account exists for that email, a reset link has been sent." };
    if (!limited.allowed) return json({ error: "Too many reset requests. Please wait and try again.", code: "rate_limited" }, 429);
    if (email) {
      const account = await readStored(email);
      if (account) {
        const token = randomBytes(24).toString("base64url");
        const record = { accountId: account.id, email: account.email, expiresAt: Date.now() + RESET_TTL_MS };
        resetTokens.set(hashToken(token), record);
        if (platformStatus().storageConfigured) {
          await redis(["SET", `cvgulf:reset:${hashToken(token)}`, JSON.stringify(record), "EX", Math.ceil(RESET_TTL_MS / 1000)]);
        }
        lastIssuedResetToken = token;
        const locale = localeFromBody(raw, account.locale ?? "en");
        if (locale !== account.locale) {
          await saveAccountLocale(account.email, locale);
        }
        const link = `${new URL(request.url).origin}/login?reset=${encodeURIComponent(token)}`;
        await sendTransactionalEmail({
          to: account.email,
          subject: locale === "ar" ? "إعادة تعيين كلمة مرور سي في جلف برو" : "Reset your CV Gulf Pro password",
          text:
            locale === "ar"
              ? `استخدم هذا الرابط لاختيار كلمة مرور جديدة. ينتهي خلال ٣٠ دقيقة ويمكن استخدامه مرة واحدة.\n\n${link}`
              : `Use this link to choose a new password. It expires in 30 minutes and can be used once.\n\n${link}`,
        });
      }
    }
    return json(same);
  }

  if (action === "reset-password") {
    const raw = await bodyOf(request);
    const token = typeof raw === "object" && raw && "token" in raw ? String((raw as { token?: string }).token ?? "") : "";
    const password = typeof raw === "object" && raw && "password" in raw ? String((raw as { password?: string }).password ?? "") : "";
    if (!token || password.length < 8 || password.length > 72) {
      return json({ error: "Use a valid reset link and a password of at least 8 characters.", code: "invalid" }, 400);
    }
    const hashed = hashToken(token);
    let record = resetTokens.get(hashed) ?? null;
    if (!record && platformStatus().storageConfigured) {
      const reply = await redis(["GET", `cvgulf:reset:${hashed}`]);
      if (reply.ok && typeof reply.result === "string" && reply.result) {
        try {
          record = JSON.parse(reply.result) as { accountId: string; email: string; expiresAt: number };
        } catch {
          record = null;
        }
      }
    }
    resetTokens.delete(hashed);
    if (platformStatus().storageConfigured) await redis(["DEL", `cvgulf:reset:${hashed}`]);
    if (!record || record.expiresAt < Date.now()) {
      return json({ error: "This reset link is invalid or has expired.", code: "invalid_token" }, 400);
    }
    const account = (await readStoredById(record.accountId)) ?? (await readStored(record.email));
    if (!account) return json({ error: "This reset link is invalid or has expired.", code: "invalid_token" }, 400);
    const next = hashPassword(password);
    account.salt = next.salt;
    account.passwordHash = next.passwordHash;
    account.sessionVersion = (account.sessionVersion ?? 0) + 1;
    await saveStored(account);
    return authResponse(request, account, 200, { user: publicUser(account), reset: true });
  }

  if (action === "resend-verification") {
    const session = sessionUser(request);
    if (!session) return json({ error: "Sign in to resend the verification email.", code: "unauthorized" }, 401);
    const account = await readAccount(request, session.email);
    if (!account) return json({ error: "Sign in to resend the verification email.", code: "unauthorized" }, 401);
    if (account.emailVerified) return json({ ok: true, alreadyVerified: true });
    const raw = await bodyOf(request);
    const locale = localeFromBody(raw, account.locale ?? "en");
    if (locale !== account.locale) {
      await saveAccountLocale(account.email, locale);
      account.locale = locale;
    }
    const issued = await issueVerificationToken(account, new URL(request.url).origin, locale);
    lastIssuedVerifyToken = issued.token;
    if (!issued.sent) {
      return json({
        ok: false,
        sent: false,
        code: issued.reason || "email_send_failed",
        message: "The verification email could not be sent. Please try again later or contact support@cvgulfpro.com.",
      }, 503);
    }
    return json({ ok: true, sent: true, message: "If this account still needs verification, a new email has been sent." });
  }

  if (action === "unlock") {
    const session = sessionUser(request);
    if (!session) return json({ error: "Sign in so lifetime access can be verified on your account.", code: "unauthorized" }, 401);
    const current = await readAccount(request, session.email);
    if (!current?.emailVerified) {
      return json({ error: "Verify your email before claiming membership access.", code: "email_unverified" }, 403);
    }

    const entitled = await hasVerifiedEntitlement(session.email, current.id);
    if (entitled) {
      const account = (await readAccount(request, session.email)) ?? { ...session, salt: "", passwordHash: "", unlocked: true };
      account.unlocked = true;
      await saveStored(account);
      return authResponse(request, account, 200, { user: publicUser(account), payment: "verified" });
    }

    if (process.env.ALLOW_DEMO_UNLOCK !== "true") {
      return json(
        {
          error: "Payment verification is required to unlock 49 AED Lifetime Access. Complete PayNow checkout to activate your account.",
          code: "payment_required",
        },
        402,
      );
    }

    const account = (await readAccount(request, session.email)) ?? { ...session, salt: "", passwordHash: "", unlocked: false };
    if (!account.passwordHash) return json({ error: "Sign in again so we can save lifetime access on your account.", code: "unauthorized" }, 401);
    account.unlocked = true;
    await saveStored(account);
    return authResponse(request, account, 200, { user: publicUser(account), payment: "demo" });
  }

  const raw = await bodyOf(request);
  if (action === "signup") {
    const parsed = SignupInput.safeParse(raw);
    if (!parsed.success) return json({ error: "Use your name, a valid email, and a password of at least 8 characters.", code: "invalid" }, 400);
    const email = parsed.data.email.toLowerCase();
    if (await readAccount(request, email)) return json({ error: "An account with that email already exists. Log in instead.", code: "invalid" }, 409);
    const { salt, passwordHash } = hashPassword(parsed.data.password);
    const account: Account = { id: randomBytes(12).toString("base64url"), email, name: parsed.data.name, salt, passwordHash, unlocked: false, emailVerified: false, locale: parsed.data.locale ?? "en" };
    await saveStored(account);
    await saveAccountLocale(account.email, account.locale ?? "en");
    const issued = await issueVerificationToken(account, new URL(request.url).origin, account.locale);
    lastIssuedVerifyToken = issued.token;
    return authResponse(request, account, 201, {
      user: publicUser(account),
      verificationRequired: true,
      verificationEmailSent: issued.sent,
      message: verificationEmailMessage(issued.sent),
    });
  }

  const parsed = LoginInput.safeParse(raw);
  if (!parsed.success) return json({ error: "Check the email and password.", code: "invalid" }, 400);
  const email = parsed.data.email.toLowerCase();
  const account = await readAccount(request, email);
  if (!account || !passwordMatches(parsed.data.password, account)) {
    return json({ error: "That email and password do not match an account.", code: "unauthorized" }, 401);
  }
  const entitled = account.emailVerified ? await hasVerifiedEntitlement(email, account.id) : false;
  if (entitled && !account.unlocked) {
    account.unlocked = true;
    await saveStored(account);
  }
  return authResponse(request, account, 200, { user: publicUser(account) });
}
