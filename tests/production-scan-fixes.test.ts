import { existsSync, readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markEmailVerifiedForTests, peekResetTokenForTests, resetAuthStoreForTests, saveAccountLocale } from "../server/auth.js";
import { resetAiMeteringForTests, setBreakerState } from "../server/ai-metering.js";
import { peekLastTransactionalEmailForTests, resetLastTransactionalEmailForTests } from "../server/email.js";
import { firecrawlAdapter, joobleAdapter } from "../server/job-adapters.js";
import { aggregateJobs, resetJobCacheForTests } from "../server/job-aggregator.js";
import { latestPaymentForUser, redactEmails, resetPaynowStoreForTests } from "../server/payments-paynow.js";
import { resetRateLimitMemoryForTests } from "../server/ratelimit.js";
import { route } from "../server/router.js";
import { resetUsageStoreForTests } from "../server/usage.js";
import { legalCopy } from "../src/lib/ui-copy.js";
import { termsCopy } from "../src/lib/page-copy.js";
import type { JobSearchQuery } from "../server/job-types.js";

const KEY = "paynow-integration-key-for-tests";
const originalFetch = globalThis.fetch;

function cookies(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

async function signup(email: string, locale?: "en" | "ar") {
  const res = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Scan User", email, password: "harbor-49-ok", locale }),
  }));
  return { res, cookie: cookies(res) };
}

describe("Production scan fixes", () => {
  beforeEach(() => {
    process.env.SESSION_SECRET = "test-session-secret-value-32chars!!";
    resetAuthStoreForTests();
    resetPaynowStoreForTests();
    resetUsageStoreForTests();
    resetRateLimitMemoryForTests();
    resetAiMeteringForTests();
    resetLastTransactionalEmailForTests();
    resetJobCacheForTests();
    delete process.env.FF_USAGE_LIMITS;
    delete process.env.FF_BOT_PROTECTION;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.PAYNOW_INTEGRATION_ID;
    delete process.env.PAYNOW_INTEGRATION_KEY;
    delete process.env.FF_USAGE_LIMITS;
    delete process.env.JOOBLE_API_KEY;
    delete process.env.FIRECRAWL_API_KEY;
    delete process.env.RAPIDAPI_KEY;
  });

  it("returns a generic PayNow error, hides merchant details, and does not keep a phantom pending order", async () => {
    process.env.PAYNOW_INTEGRATION_ID = "999";
    process.env.PAYNOW_INTEGRATION_KEY = KEY;
    const leak = "Invalid merchant email s***@example.co.zw test mode enabled";
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("initiatetransaction")) {
        return new Response(new URLSearchParams({ status: "Error", error: leak }).toString());
      }
      return originalFetch(input);
    }) as typeof fetch;

    const email = `pay.fail.${Date.now()}@example.com`;
    const { cookie } = await signup(email);
    await markEmailVerifiedForTests(email);
    const init = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    }));
    expect(init.status).toBe(502);
    const body = (await init.json()) as { error: string };
    expect(body.error).toBe("Payment could not be started. Please try again or contact support@cvgulfpro.com.");
    expect(JSON.stringify(body)).not.toContain("example.co.zw");
    expect(JSON.stringify(body).toLowerCase()).not.toContain("test mode");
    expect(JSON.stringify(body)).not.toContain("s***@");

    const me = await route(new Request("https://www.cvgulfpro.com/api/auth/me", { headers: { cookie } }));
    const user = ((await me.json()) as { user: { id: string } }).user;
    expect(await latestPaymentForUser(user.id)).toBeNull();
  });

  it("saves a pending membership order only after PayNow returns Ok with a verified hash", async () => {
    process.env.PAYNOW_INTEGRATION_ID = "999";
    process.env.PAYNOW_INTEGRATION_KEY = KEY;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("initiatetransaction")) {
        const fields: Record<string, string> = {
          status: "Ok",
          browserurl: "https://www.paynow.co.zw/interface/browse",
          pollurl: "https://www.paynow.co.zw/interface/poll",
        };
        const { computePaynowHash } = await import("../server/payments-paynow.js");
        fields.hash = computePaynowHash(fields, KEY);
        return new Response(new URLSearchParams(fields).toString());
      }
      return originalFetch(input);
    }) as typeof fetch;

    const email = `pay.ok.${Date.now()}@example.com`;
    const { cookie } = await signup(email);
    await markEmailVerifiedForTests(email);
    const init = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    }));
    expect(init.status).toBe(200);
    const payload = (await init.json()) as { reference: string; redirectUrl: string };
    expect(payload.redirectUrl).toContain("paynow.co.zw");
    const me = await route(new Request("https://www.cvgulfpro.com/api/auth/me", { headers: { cookie } }));
    const user = ((await me.json()) as { user: { id: string } }).user;
    const stored = await latestPaymentForUser(user.id);
    expect(stored?.status).toBe("pending");
    expect(stored?.reference).toBe(payload.reference);
  });

  it("does not keep a pending add-on order when PayNow initiation fails", async () => {
    process.env.PAYNOW_INTEGRATION_ID = "999";
    process.env.PAYNOW_INTEGRATION_KEY = KEY;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("initiatetransaction")) {
        return new Response(new URLSearchParams({ status: "Error", error: "Merchant s***@shop.test is in test mode" }).toString());
      }
      return originalFetch(input);
    }) as typeof fetch;
    const email = `addon.fail.${Date.now()}@example.com`;
    const { cookie } = await signup(email);
    await markEmailVerifiedForTests(email);
    const init = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ addonType: "credit_pack_25" }),
    }));
    expect(init.status).toBe(502);
    const body = (await init.json()) as { error: string; reference: string };
    expect(body.error).toContain("Payment could not be started");
    expect(JSON.stringify(body)).not.toContain("shop.test");
    const status = await route(new Request(`https://www.cvgulfpro.com/api/payments/addon/status?reference=${encodeURIComponent(body.reference)}`, {
      headers: { cookie },
    }));
    expect(status.status).toBe(404);
  });

  it("returns 401 for unauthenticated parse and resignation", async () => {
    process.env.FF_USAGE_LIMITS = "true";
    const parse = await route(new Request("https://www.cvgulfpro.com/api/cv/parse", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ language: "en", text: "Jane Doe software engineer with ten years of experience in Dubai." }),
    }));
    const resignation = await route(new Request("https://www.cvgulfpro.com/api/cv/resignation", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ draft: "Please accept this letter as formal notice of my resignation from the position of Operations Manager." }),
    }));
    expect(parse.status).toBe(401);
    expect(resignation.status).toBe(401);
  });

  it("rate-limits signed-in parse and resignation requests", async () => {
    process.env.FF_USAGE_LIMITS = "true";
    const email = `limit.${Date.now()}@example.com`;
    const { cookie } = await signup(email);
    let last = 0;
    for (let i = 0; i < 11; i += 1) {
      const res = await route(new Request("https://www.cvgulfpro.com/api/cv/parse", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ language: "en", text: "Jane Doe software engineer with ten years of experience in Dubai." }),
      }));
      last = res.status;
    }
    expect(last).toBe(429);

    resetRateLimitMemoryForTests();
    let resignLast = 0;
    for (let i = 0; i < 11; i += 1) {
      const res = await route(new Request("https://www.cvgulfpro.com/api/cv/resignation", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ draft: "Please accept this letter as formal notice of my resignation from the position of Operations Manager." }),
      }));
      resignLast = res.status;
    }
    expect(resignLast).toBe(429);
  });

  it("blocks parse and resignation when the AI breaker is paused", async () => {
    process.env.FF_USAGE_LIMITS = "true";
    const email = `breaker.${Date.now()}@example.com`;
    const { cookie } = await signup(email);
    await setBreakerState(true, "test");
    const parse = await route(new Request("https://www.cvgulfpro.com/api/cv/parse", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ language: "en", text: "Jane Doe software engineer with ten years of experience in Dubai." }),
    }));
    const resignation = await route(new Request("https://www.cvgulfpro.com/api/cv/resignation", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ draft: "Please accept this letter as formal notice of my resignation from the position of Operations Manager." }),
    }));
    expect(parse.status).toBe(503);
    expect(resignation.status).toBe(503);
    expect(((await parse.json()) as { code: string }).code).toBe("ai_breaker_paused");
  });

  it("rejects a revoked session on applications, library, and networking events", async () => {
    const email = `revoke.${Date.now()}@example.com`;
    const { cookie } = await signup(email);
    await route(new Request("https://www.cvgulfpro.com/api/auth/forgot-password", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.40" },
      body: JSON.stringify({ email }),
    }));
    const token = peekResetTokenForTests();
    expect(token).toBeTruthy();
    const reset = await route(new Request("https://www.cvgulfpro.com/api/auth/reset-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, password: "harbor-49-new" }),
    }));
    expect(reset.status).toBe(200);

    const applications = await route(new Request("https://www.cvgulfpro.com/api/applications", { headers: { cookie } }));
    const library = await route(new Request("https://www.cvgulfpro.com/api/auth/library", { headers: { cookie } }));
    const events = await route(new Request("https://www.cvgulfpro.com/api/networking-events", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ city: "Dubai" }),
    }));
    expect(applications.status).toBe(401);
    expect(library.status).toBe(401);
    expect(events.status).toBe(401);
  });

  it("decodes HTML entities in Firecrawl titles and snippets", async () => {
    process.env.FIRECRAWL_API_KEY = "firecrawl-test-key";
    globalThis.fetch = (async () =>
      new Response(JSON.stringify({
        data: {
          web: [
            {
              url: "https://www.linkedin.com/jobs/view/391199",
              title: "ICT &amp; ELV Engineer at Gulf Systems — Dubai, United Arab Emirates | LinkedIn Jobs",
              description: "Dubai, United Arab Emirates. ICT &amp; ELV Engineer role.",
            },
          ],
        },
      }), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
    const query: JobSearchQuery = {
      keywords: "engineer",
      country: "UAE",
      emirate: "Dubai",
      recency: "",
      jobType: "",
      salaryMin: null,
      source: "",
      limit: 10,
      page: 1,
      offset: 0,
    };
    const jobs = await firecrawlAdapter.search(query, AbortSignal.timeout(1000));
    expect(jobs[0]?.title).toContain("ICT & ELV Engineer");
    expect(jobs[0]?.title).not.toContain("&amp;");
    expect(jobs[0]?.snippet).toContain("ICT & ELV");
  });

  it("skips Jooble for non-UAE countries when only a UAE key is configured", async () => {
    process.env.JOOBLE_API_KEY = "jooble-uae-key";
    delete process.env.FIRECRAWL_API_KEY;
    delete process.env.RAPIDAPI_KEY;
    let joobleCalls = 0;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("jooble")) {
        joobleCalls += 1;
        return new Response("forbidden", { status: 403 });
      }
      return new Response("{}", { status: 500 });
    }) as typeof fetch;
    const result = await aggregateJobs({
      keywords: "teacher",
      country: "KSA",
      emirate: "",
      recency: "",
      jobType: "",
      salaryMin: null,
      source: "",
      limit: 10,
      page: 1,
      offset: 0,
    });
    const jooble = result.sources.find((item) => item.id === "jooble");
    expect(jooble?.status).toBe("skipped");
    expect(jooble?.reason).toBe("not_covered");
    expect(jooble?.error).toBeUndefined();
    expect(joobleCalls).toBe(0);
    process.env.JOOBLE_DAILY_CAP = "1";
    resetJobCacheForTests();
    await aggregateJobs({
      keywords: "teacher",
      country: "KSA",
      emirate: "",
      recency: "",
      jobType: "",
      salaryMin: null,
      source: "",
      limit: 10,
      page: 1,
      offset: 0,
    });
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      if (String(input).includes("jooble")) {
        joobleCalls += 1;
        return new Response(JSON.stringify({ jobs: [] }), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response("{}", { status: 500 });
    }) as typeof fetch;
    const uae = await aggregateJobs({
      keywords: "teacher",
      country: "UAE",
      emirate: "Dubai",
      recency: "",
      jobType: "",
      salaryMin: null,
      source: "",
      limit: 10,
      page: 1,
      offset: 0,
    });
    expect(uae.sources.find((item) => item.id === "jooble")?.status).not.toBe("capped");
    expect(joobleCalls).toBe(1);
    delete process.env.JOOBLE_DAILY_CAP;
    await expect(joobleAdapter.search({
      keywords: "teacher",
      country: "KSA",
      emirate: "",
      recency: "",
      jobType: "",
      salaryMin: null,
      source: "",
      limit: 10,
      page: 1,
      offset: 0,
    }, AbortSignal.timeout(1000))).rejects.toThrow(/not_covered/);
  });

  it("sends Arabic verification and reset emails when the user is on AR", async () => {
    const email = `ar.mail.${Date.now()}@example.com`;
    await signup(email, "ar");
    const verifyMail = peekLastTransactionalEmailForTests();
    expect(verifyMail?.subject).toContain("سي في جلف برو");
    expect(verifyMail?.text).toContain("أكّد هذا البريد");

    resetLastTransactionalEmailForTests();
    await route(new Request("https://www.cvgulfpro.com/api/auth/forgot-password", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.41" },
      body: JSON.stringify({ email, locale: "ar" }),
    }));
    const resetMail = peekLastTransactionalEmailForTests();
    expect(resetMail?.subject).toContain("إعادة تعيين");
    expect(resetMail?.text).toContain("كلمة مرور جديدة");
  });

  it("shows coming-soon pages, 44px language toggles, and per-route titles", () => {
    const platinum = readFileSync(new URL("../src/components/Platinum.tsx", import.meta.url), "utf8");
    const overstay = readFileSync(new URL("../src/components/OverstayGuide.tsx", import.meta.url), "utf8");
    const header = readFileSync(new URL("../src/components/SiteHeader.tsx", import.meta.url), "utf8");
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    const jobs = readFileSync(new URL("../src/components/Jobs.tsx", import.meta.url), "utf8");
    expect(platinum).toContain("ComingSoon");
    expect(platinum).not.toContain("Navigate to=\"/\"");
    expect(overstay).toContain("ComingSoon");
    expect(header).toContain("min-h-11 min-w-11");
    expect(app).toContain("Live Gulf Jobs | CV Gulf Pro");
    expect(app).toContain("وظائف الخليج المباشرة | سي في جلف برو");
    expect(jobs).toContain("/images/dubai-difc-parallax.webp");
    expect(existsSync(new URL("../server/paynow.ts", import.meta.url))).toBe(false);
  });

  it("finalises legal pages without a draft banner, operator names, or a named governing law", () => {
    const legalPages = readFileSync(new URL("../src/components/LegalPages.tsx", import.meta.url), "utf8");
    const termsPage = readFileSync(new URL("../src/components/Terms.tsx", import.meta.url), "utf8");
    const termsEn = termsCopy("en");
    const termsAr = termsCopy("ar");
    const privacy = legalCopy("en");
    const refund = legalCopy("en");
    expect(legalPages).not.toContain("DraftBanner");
    expect(termsPage).not.toContain("DraftBanner");
    expect(termsEn.s7Body).toContain("support@cvgulfpro.com");
    expect(termsEn.s7Body).toContain("30 days");
    expect(termsEn.s7Body).toContain("country of residence");
    expect(termsEn.s7Title.toLowerCase()).not.toContain("governing law");
    expect(termsEn.s7Body.toLowerCase()).not.toContain("uae");
    expect(termsAr.s7Body).toContain("٣٠ يومًا");
    expect(privacy.privacyContactBody).toContain("support@cvgulfpro.com");
    expect(refund.refundBody).toContain("14-day money-back guarantee, no questions asked");
    const publicBlob = [
      legalPages,
      termsPage,
      JSON.stringify(termsEn),
      JSON.stringify(termsAr),
      JSON.stringify(privacy),
      JSON.stringify(refund),
      readFileSync(new URL("../index.html", import.meta.url), "utf8"),
      readFileSync(new URL("../public/sitemap.xml", import.meta.url), "utf8"),
    ].join("\n").toLowerCase();
    expect(publicBlob).not.toMatch(/zimbabwe|shermax|harare|\bfze\b/);
    expect(privacy.privacyAiBody).toContain("only to deliver the service");
    expect(privacy.privacyRetentionBody).toContain("30 days");
    expect(privacy.privacyWhatsappBody).toContain("STOP");
    expect(refund.refundTimingBody).toContain("7 business days");
  });

  it("redacts masked emails that use asterisks in the domain", () => {
    expect(redactEmails("merchant a***@g***.com failed")).toBe("merchant [redacted-email] failed");
    expect(redactEmails("s****@*****.co.zw test mode")).toBe("[redacted-email] test mode");
  });

  it("returns 503 and saves no add-on order when PayNow is unconfigured", async () => {
    delete process.env.PAYNOW_INTEGRATION_ID;
    delete process.env.PAYNOW_INTEGRATION_KEY;
    const email = `addon.off.${Date.now()}@example.com`;
    const { cookie } = await signup(email);
    await markEmailVerifiedForTests(email);
    const init = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ addonType: "credit_pack_25" }),
    }));
    expect(init.status).toBe(503);
    const body = (await init.json()) as { error: string; reference?: string };
    expect(body.error).toBe("Payment could not be started. Please try again or contact support@cvgulfpro.com.");
    expect(body.reference).toBeUndefined();
    const status = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/status", { headers: { cookie } }));
    expect(status.status).toBe(404);
  });

  it("keeps last-email memory in test mode only", async () => {
    const email = `mail.mem.${Date.now()}@example.com`;
    await signup(email, "en");
    expect(peekLastTransactionalEmailForTests()?.to).toBe(email);
    const previousVitest = process.env.VITEST;
    const previousNode = process.env.NODE_ENV;
    delete process.env.VITEST;
    process.env.NODE_ENV = "production";
    process.env.VERCEL_ENV = "production";
    expect(peekLastTransactionalEmailForTests()).toBeNull();
    process.env.VITEST = previousVitest;
    process.env.NODE_ENV = previousNode;
    delete process.env.VERCEL_ENV;
  });

  it("persists locale with a targeted field write instead of rewriting the whole account", async () => {
    const commands: string[] = [];
    process.env.UPSTASH_REDIS_REST_URL = "https://example.upstash.io";
    process.env.UPSTASH_REDIS_REST_TOKEN = "test-token";
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      if (!String(input).includes("upstash.io")) return originalFetch(input, init);
      const command = JSON.parse(String(init?.body ?? "[]")) as Array<string | number>;
      commands.push(command.map(String).join(" "));
      return Response.json({ result: "OK" });
    }) as typeof fetch;

    const email = `locale.field.${Date.now()}@example.com`;
    await saveAccountLocale(email, "ar");
    expect(commands).toEqual([`SET cvgulf:user:locale:${email} ar`]);
    expect(commands.some((command) => command.startsWith(`SET cvgulf:user:${email} `))).toBe(false);
    delete process.env.UPSTASH_REDIS_REST_URL;
    delete process.env.UPSTASH_REDIS_REST_TOKEN;
    globalThis.fetch = originalFetch;
  });
});
