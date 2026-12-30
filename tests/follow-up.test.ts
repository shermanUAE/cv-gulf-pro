import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markEmailVerifiedForTests, resetAuthStoreForTests } from "../server/auth.js";
import middleware, { contentSecurityPolicy } from "../middleware.js";
import { computePaynowHash, resetPaynowStoreForTests } from "../server/payments-paynow.js";
import { resetRateLimitMemoryForTests } from "../server/ratelimit.js";
import { route } from "../server/router.js";
import { resetUsageStoreForTests } from "../server/usage.js";
import { aiToolsCopy, memberToolsCopy } from "../src/lib/ui-copy";

const KEY = "paynow-integration-key-for-tests";
const originalFetch = globalThis.fetch;
const redis = new Map<string, string>();
const arabic = /[\u0600-\u06FF]/;
let lockSets = 0;

function cookies(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

function hashFields(fields: Record<string, string>) {
  return computePaynowHash(fields, KEY);
}

function installRedisAndPaynowMock() {
  process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
  process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes("initiatetransaction")) {
      const fields: Record<string, string> = {
        status: "Ok",
        browserurl: "https://www.paynow.co.zw/interface/browse",
        pollurl: "https://www.paynow.co.zw/interface/poll",
      };
      fields.hash = hashFields(fields);
      return new Response(new URLSearchParams(fields).toString());
    }
    if (url.includes("/poll")) {
      const fields: Record<string, string> = { status: "Paid", amount: "7.90" };
      fields.hash = hashFields(fields);
      return new Response(new URLSearchParams(fields).toString());
    }
    if (!url.includes("upstash.io")) return originalFetch(input, init);
    const command = JSON.parse(String(init?.body ?? "[]")) as Array<string | number>;
    const op = String(command[0] ?? "").toUpperCase();
    if (op === "GET") {
      const key = String(command[1]);
      if (key.startsWith("cvgulf:addon:order:")) await new Promise((resolve) => setTimeout(resolve, 25));
      return Response.json({ result: redis.get(key) ?? null });
    }
    if (op === "SET") {
      const key = String(command[1]);
      const value = String(command[2]);
      const nx = command.map(String).includes("NX");
      if (nx && redis.has(key)) return Response.json({ result: null });
      redis.set(key, value);
      if (nx && key.startsWith("cvgulf:addon:lock:")) lockSets += 1;
      return Response.json({ result: "OK" });
    }
    if (op === "DEL") {
      redis.delete(String(command[1]));
      return Response.json({ result: 1 });
    }
    return Response.json({ result: [1, 9] });
  }) as typeof fetch;
}

async function signup(email: string) {
  const res = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Follow Up", email, password: "harbor-49-ok" }),
  }));
  await markEmailVerifiedForTests(email);
  return cookies(res);
}

describe("Follow-up fixes", () => {
  beforeEach(() => {
    process.env.SESSION_SECRET = "test-session-secret-value-32chars!!";
    redis.clear();
    lockSets = 0;
    resetAuthStoreForTests();
    resetPaynowStoreForTests();
    resetUsageStoreForTests();
    resetRateLimitMemoryForTests();
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.PAYNOW_INTEGRATION_ID;
    delete process.env.PAYNOW_INTEGRATION_KEY;
    delete process.env.VERCEL_ENV;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.PAYNOW_INTEGRATION_ID;
    delete process.env.PAYNOW_INTEGRATION_KEY;
    delete process.env.VERCEL_ENV;
  });

  it("translates leftover CV AI and member-tool strings for Arabic", () => {
    const tools = aiToolsCopy("ar");
    const member = memberToolsCopy("ar");
    expect(tools.improveBullets).toMatch(arabic);
    expect(tools.generateBullets).toMatch(arabic);
    expect(tools.matchThisJob).toMatch(arabic);
    expect(member.liveJobs).toMatch(arabic);
    expect(aiToolsCopy("en").improveBullets).toBe("Improve bullets");
    expect(memberToolsCopy("en").liveJobs).toBe("Live UAE Jobs");
    const blob = JSON.stringify({ tools, member });
    expect(blob).not.toContain("Improve bullets");
    expect(blob).not.toContain("Generate bullets");
    expect(blob).not.toContain("Match this job");
    expect(blob).not.toContain("Live UAE Jobs");
    const aiSource = readFileSync(new URL("../src/components/CvAiTools.tsx", import.meta.url), "utf8");
    const memberSource = readFileSync(new URL("../src/components/MemberTools.tsx", import.meta.url), "utf8");
    expect(aiSource).toContain("aiToolsCopy");
    expect(aiSource).not.toContain("Improve bullets");
    expect(aiSource).not.toContain("Generate bullets");
    expect(aiSource).not.toContain("Match this job");
    expect(memberSource).toContain("memberToolsCopy");
    expect(memberSource).not.toContain("Live UAE Jobs");
  });

  it("grants add-on credits once when two fulfilments of the same order run together", async () => {
    process.env.PAYNOW_INTEGRATION_ID = "12345";
    process.env.PAYNOW_INTEGRATION_KEY = KEY;
    installRedisAndPaynowMock();
    const cookie = await signup(`addon.lock.${Date.now()}@example.com`);
    const initiate = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ addonType: "credit_pack_25" }),
    }));
    expect(initiate.status).toBe(200);
    const created = (await initiate.json()) as { reference: string };
    const fields = { reference: created.reference, status: "Paid", amount: "7.90" };
    const payload = new URLSearchParams({ ...fields, hash: hashFields(fields) }).toString();
    const post = () => route(new Request("https://www.cvgulfpro.com/api/payments/addon/webhook", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: payload,
    }));
    const [first, second] = await Promise.all([post(), post()]);
    expect([first.status, second.status].every((status) => status === 200)).toBe(true);
    const usage = await route(new Request("https://www.cvgulfpro.com/api/usage/me", { headers: { cookie } }));
    const body = (await usage.json()) as { credits?: number };
    expect(body.credits).toBe(25);
    expect(lockSets).toBeGreaterThanOrEqual(1);
  });

  it("allows the preview toolbar hosts only when VERCEL_ENV is preview", () => {
    const production = contentSecurityPolicy("production");
    const preview = contentSecurityPolicy("preview");
    const unset = contentSecurityPolicy(undefined);
    expect(production).not.toContain("vercel.live");
    expect(production).not.toContain("pusher.com");
    expect(unset).not.toContain("vercel.live");
    expect(unset).not.toContain("pusher.com");
    expect(preview).toContain("https://vercel.live");
    expect(preview).toContain("wss://ws-us3.pusher.com");
    const vercel = readFileSync(new URL("../vercel.json", import.meta.url), "utf8");
    expect(vercel).not.toContain("vercel.live");
    expect(vercel).not.toContain("pusher.com");
    const source = readFileSync(new URL("../middleware.ts", import.meta.url), "utf8");
    expect(source).toContain("VERCEL_ENV");
    expect(source).not.toMatch(/from ["']\.\//);
  });

  it("loads middleware and sets CSP from VERCEL_ENV", () => {
    process.env.VERCEL_ENV = "production";
    const production = middleware();
    expect(production.headers.get("x-middleware-next")).toBe("1");
    expect(production.headers.get("Content-Security-Policy")).toBe(contentSecurityPolicy("production"));
    expect(production.headers.get("Content-Security-Policy")).not.toContain("vercel.live");

    process.env.VERCEL_ENV = "preview";
    const preview = middleware();
    expect(preview.headers.get("Content-Security-Policy")).toContain("https://vercel.live");
    expect(preview.headers.get("Content-Security-Policy")).toContain("wss://ws-us3.pusher.com");
  });
});
