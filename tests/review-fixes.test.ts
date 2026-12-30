import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markEmailVerifiedForTests, resetAuthStoreForTests } from "../server/auth.js";
import { computePaynowHash, resetPaynowStoreForTests } from "../server/payments-paynow.js";
import { resetRateLimitMemoryForTests } from "../server/ratelimit.js";
import { route } from "../server/router.js";
import { resetUsageStoreForTests } from "../server/usage.js";
import { authCopy, builderCopy, dashboardCopy } from "../src/lib/ui-copy";

const KEY = "paynow-integration-key-for-tests";
const originalFetch = globalThis.fetch;
const redis = new Map<string, string>();
let entitlementWrites = 0;

function cookies(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

function installRedisMock() {
  process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
  process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (!url.includes("upstash.io")) return originalFetch(input, init);
    const parsed = JSON.parse(String(init?.body ?? "[]")) as unknown;
    const run = (command: Array<string | number>) => {
      const op = String(command[0] ?? "").toUpperCase();
      if (op === "GET") return redis.get(String(command[1])) ?? null;
      if (op === "SET") {
        const key = String(command[1]);
        const value = String(command[2]);
        const nx = command.map(String).includes("NX");
        if (nx && redis.has(key)) return null;
        redis.set(key, value);
        if (key.startsWith("cvgulf:entitlement:")) entitlementWrites += 1;
        return "OK";
      }
      if (op === "DEL") {
        redis.delete(String(command[1]));
        return 1;
      }
      return [1, 9];
    };
    if (url.includes("/pipeline") && Array.isArray(parsed)) {
      return Response.json((parsed as Array<Array<string | number>>).map((command) => ({ result: run(command) })));
    }
    return Response.json({ result: run(parsed as Array<string | number>) });
  }) as typeof fetch;
}

async function signup(email: string) {
  const res = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Review User", email, password: "harbor-49-ok" }),
  }));
  await markEmailVerifiedForTests(email);
  return cookies(res);
}

describe("PR review fixes", () => {
  beforeEach(() => {
    process.env.SESSION_SECRET = "test-session-secret-value-32chars!!";
    redis.clear();
    entitlementWrites = 0;
    resetAuthStoreForTests();
    resetPaynowStoreForTests();
    resetUsageStoreForTests();
    resetRateLimitMemoryForTests();
    delete process.env.CVGP_TEST_PRODUCTION;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.WHATSAPP_APP_SECRET;
    delete process.env.PAYNOW_INTEGRATION_ID;
    delete process.env.PAYNOW_INTEGRATION_KEY;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.CVGP_TEST_PRODUCTION;
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    delete process.env.WHATSAPP_APP_SECRET;
  });

  it("finds the latest add-on payment in production from Redis with no memory fallback", async () => {
    process.env.CVGP_TEST_PRODUCTION = "true";
    process.env.PAYNOW_INTEGRATION_ID = "12345";
    process.env.PAYNOW_INTEGRATION_KEY = KEY;
    installRedisMock();
    const redisFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("initiatetransaction")) {
        const fields: Record<string, string> = {
          status: "Ok",
          browserurl: "https://www.paynow.co.zw/interface/browse",
          pollurl: "https://www.paynow.co.zw/interface/poll",
        };
        fields.hash = computePaynowHash(fields, KEY);
        return new Response(new URLSearchParams(fields).toString());
      }
      return redisFetch(input, init);
    }) as typeof fetch;
    const cookie = await signup("addon-prod@example.com");
    const initiate = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ addonType: "credit_pack_25" }),
    }));
    expect(initiate.status).toBe(200);
    const created = (await initiate.json()) as { reference: string };
    resetUsageStoreForTests();
    resetAuthStoreForTests();
    const status = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/status", {
      headers: { cookie },
    }));
    const body = (await status.json()) as { reference?: string; error?: string };
    expect(status.status).toBe(200);
    expect(body.reference).toBe(created.reference);
    expect(body.error).toBeUndefined();
  });

  it("lets only one of two concurrent paid membership updates unlock the account", async () => {
    process.env.PAYNOW_INTEGRATION_ID = "12345";
    process.env.PAYNOW_INTEGRATION_KEY = KEY;
    installRedisMock();
    const redisFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("initiatetransaction")) {
        const fields: Record<string, string> = {
          status: "Ok",
          browserurl: "https://www.paynow.co.zw/interface/browse",
          pollurl: "https://www.paynow.co.zw/interface/poll",
        };
        fields.hash = computePaynowHash(fields, KEY);
        return new Response(new URLSearchParams(fields).toString());
      }
      if (url.includes("/poll")) {
        const fields: Record<string, string> = { status: "Paid", amount: "13.35", reference: "" };
        fields.hash = computePaynowHash(fields, KEY);
        return new Response(new URLSearchParams(fields).toString());
      }
      return redisFetch(input, init);
    }) as typeof fetch;
    const cookie = await signup("lock@example.com");
    const initiate = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({}),
    }));
    const created = (await initiate.json()) as { reference: string };
    const fields = {
      reference: created.reference,
      paynowreference: "PN-LOCK",
      amount: "13.35",
      status: "Paid",
    };
    const hash = computePaynowHash(fields, KEY);
    const payload = new URLSearchParams({ ...fields, hash }).toString();
    const post = () => route(new Request("https://www.cvgulfpro.com/api/payments/paynow/webhook", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: payload,
    }));
    const [first, second] = await Promise.all([post(), post()]);
    expect([first.status, second.status].every((status) => status === 200)).toBe(true);
    const me = await route(new Request("https://www.cvgulfpro.com/api/auth/me", { headers: { cookie } }));
    const user = (await me.json()) as { user?: { unlocked?: boolean } };
    expect(user.user?.unlocked).toBe(true);
    expect(entitlementWrites).toBe(1);
  });

  it("refuses unsigned WhatsApp webhook posts in production", async () => {
    process.env.CVGP_TEST_PRODUCTION = "true";
    const missing = await route(new Request("https://www.cvgulfpro.com/api/alerts/whatsapp-webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entry: [] }),
    }));
    expect(missing.status).toBe(503);

    process.env.WHATSAPP_APP_SECRET = "whatsapp-app-secret";
    const unsigned = await route(new Request("https://www.cvgulfpro.com/api/alerts/whatsapp-webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ entry: [] }),
    }));
    expect(unsigned.status).toBe(403);

    const raw = JSON.stringify({ entry: [] });
    const signature = `sha256=${createHmac("sha256", "whatsapp-app-secret").update(raw).digest("hex")}`;
    const signed = await route(new Request("https://www.cvgulfpro.com/api/alerts/whatsapp-webhook", {
      method: "POST",
      headers: { "content-type": "application/json", "x-hub-signature-256": signature },
      body: raw,
    }));
    expect(signed.status).toBe(200);
  });

  it("keeps Arabic copy for the builder, login, and dashboard", () => {
    expect(builderCopy("ar").draftAi).toMatch(/[\u0600-\u06FF]/);
    expect(builderCopy("ar").importCv).toMatch(/[\u0600-\u06FF]/);
    expect(authCopy("ar").title).toMatch(/[\u0600-\u06FF]/);
    expect(authCopy("ar").login).toMatch(/[\u0600-\u06FF]/);
    expect(dashboardCopy("ar").studioTitle).toMatch(/[\u0600-\u06FF]/);
    expect(dashboardCopy("ar").saved).toMatch(/[\u0600-\u06FF]/);
    expect(dashboardCopy("ar").start).toMatch(/[\u0600-\u06FF]/);
  });
});
