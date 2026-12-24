import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { resetAuthStoreForTests } from "../server/auth.js";
import { resetRateLimitMemoryForTests } from "../server/ratelimit.js";
import { route } from "../server/router.js";
import { resetSigningSecretForTests } from "../server/secret.js";

const TEST_SECRET = "test-session-secret-value-32chars!!";
const OLD_FALLBACK = "cv-gulf-preview-auth-secret";

function cookieJar(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

function signWith(secret: string, payload: object) {
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const mac = createHmac("sha256", secret).update(body).digest("base64url");
  return `${body}.${mac}`;
}

describe("Task 1 — signing secret, account cookie, and Redis fail-closed", () => {
  const original = {
    SESSION_SECRET: process.env.SESSION_SECRET,
    AUTH_SECRET: process.env.AUTH_SECRET,
    CVGP_TEST_PRODUCTION: process.env.CVGP_TEST_PRODUCTION,
    UPSTASH_REDIS_REST_URL: process.env.UPSTASH_REDIS_REST_URL,
    UPSTASH_REDIS_REST_TOKEN: process.env.UPSTASH_REDIS_REST_TOKEN,
  };

  beforeEach(() => {
    process.env.SESSION_SECRET = TEST_SECRET;
    delete process.env.AUTH_SECRET;
    delete process.env.CVGP_TEST_PRODUCTION;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    resetAuthStoreForTests();
    resetRateLimitMemoryForTests();
    resetSigningSecretForTests();
  });

  afterEach(() => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    resetAuthStoreForTests();
    resetSigningSecretForTests();
  });

  it("rejects a session signed with the old hard-coded fallback secret", async () => {
    const forged = signWith(OLD_FALLBACK, {
      id: "forged",
      email: "admin@cvgulfpro.com",
      name: "Forged",
      unlocked: true,
      exp: Date.now() + 60_000,
    });
    const me = await route(new Request("https://www.cvgulfpro.com/api/auth/me", {
      headers: { cookie: `cvgulf_session=${forged}` },
    }));
    expect(me.status).toBe(200);
    const body = (await me.json()) as { user: unknown };
    expect(body.user).toBeNull();
  });

  it("does not issue a cvgulf_account cookie containing password hash or salt", async () => {
    const email = `task1.${Date.now()}@example.com`;
    const signup = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Task One", email, password: "harbor-49-ok" }),
    }));
    expect(signup.status).toBe(201);
    const cookies = signup.headers.getSetCookie();
    expect(cookies.some((cookie) => cookie.startsWith("cvgulf_session="))).toBe(true);
    expect(cookies.some((cookie) => cookie.startsWith("cvgulf_account=") && !cookie.startsWith("cvgulf_account=;"))).toBe(false);
    const joined = cookies.join("\n");
    expect(joined).not.toContain("passwordHash");
    expect(joined).not.toContain("salt");
    const session = cookies.find((cookie) => cookie.startsWith("cvgulf_session=")) ?? "";
    const token = decodeURIComponent(session.split(";")[0].slice("cvgulf_session=".length));
    const payload = JSON.parse(Buffer.from(token.split(".")[0], "base64url").toString("utf8")) as Record<string, unknown>;
    expect(payload.passwordHash).toBeUndefined();
    expect(payload.salt).toBeUndefined();
    expect(cookieJar(signup)).toContain("cvgulf_session=");
  });

  it("refuses to sign in or sign sessions in production without a 32-character secret", async () => {
    process.env.CVGP_TEST_PRODUCTION = "true";
    delete process.env.SESSION_SECRET;
    delete process.env.AUTH_SECRET;
    process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "token";

    const missing = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Prod User", email: "prod-missing@example.com", password: "harbor-49-ok" }),
    }));
    expect(missing.status).toBe(503);
    const missingBody = (await missing.json()) as { code: string };
    expect(missingBody.code).toBe("signing_secret_missing");

    process.env.SESSION_SECRET = "too-short-secret";
    const short = await route(new Request("https://www.cvgulfpro.com/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "prod-missing@example.com", password: "harbor-49-ok" }),
    }));
    expect(short.status).toBe(503);
    const shortBody = (await short.json()) as { code: string };
    expect(shortBody.code).toBe("signing_secret_missing");
  });

  it("fails closed in production when Redis is unavailable for accounts", async () => {
    process.env.CVGP_TEST_PRODUCTION = "true";
    process.env.SESSION_SECRET = TEST_SECRET;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;

    const noRedis = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Prod User", email: "prod-nored is@example.com".replace(" ", ""), password: "harbor-49-ok" }),
    }));
    expect(noRedis.status).toBe(503);
    const noRedisBody = (await noRedis.json()) as { code: string; error: string };
    expect(noRedisBody.code).toBe("account_store_unavailable");
    expect(noRedisBody.error).toBe("Account service is temporarily unavailable. Please try again shortly.");
    expect(noRedisBody.error.toLowerCase()).not.toContain("redis");

    process.env.UPSTASH_REDIS_REST_URL = "http://127.0.0.1:9";
    process.env.UPSTASH_REDIS_REST_TOKEN = "unavailable-token";
    const down = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Prod User", email: "prod-down@example.com", password: "harbor-49-ok" }),
    }));
    expect(down.status).toBe(503);
    const downBody = (await down.json()) as { code: string; error: string };
    expect(downBody.code).toBe("account_store_unavailable");
    expect(downBody.error).toBe("Account service is temporarily unavailable. Please try again shortly.");
    expect(downBody.error.toLowerCase()).not.toContain("redis");
  });
});
