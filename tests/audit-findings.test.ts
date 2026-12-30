import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markEmailVerifiedForTests, peekVerificationTokenForTests, resetAuthStoreForTests } from "../server/auth.js";
import { computePaynowHash, resetPaynowStoreForTests } from "../server/payments-paynow.js";
import { isPaynowPollUrl } from "../server/paynow-verify.js";
import { resetRateLimitMemoryForTests } from "../server/ratelimit.js";
import { route } from "../server/router.js";
import { resetUsageStoreForTests } from "../server/usage.js";
import { faqCopy, landingCopy } from "../src/lib/page-copy";
import { coverCopy, legalCopy } from "../src/lib/ui-copy";

const KEY = "paynow-integration-key-for-tests";
const originalFetch = globalThis.fetch;

function cookies(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

function hashFields(fields: Record<string, string>) {
  return computePaynowHash(fields, KEY);
}

async function signup(email: string) {
  const res = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Audit User", email, password: "harbor-49-ok" }),
  }));
  await markEmailVerifiedForTests(email);
  return { cookie: cookies(res), body: (await res.json()) as { verificationEmailSent?: boolean; message?: string } };
}

describe("Audit findings", () => {
  beforeEach(() => {
    process.env.SESSION_SECRET = "test-session-secret-value-32chars!!";
    resetAuthStoreForTests();
    resetPaynowStoreForTests();
    resetUsageStoreForTests();
    resetRateLimitMemoryForTests();
    delete process.env.RESEND_API_KEY;
    delete process.env.CRON_SECRET;
    delete process.env.PAYNOW_INTEGRATION_ID;
    delete process.env.PAYNOW_INTEGRATION_KEY;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.PAYNOW_INTEGRATION_ID;
    delete process.env.PAYNOW_INTEGRATION_KEY;
    delete process.env.CRON_SECRET;
  });

  it("reports that the verification email was not sent when Resend is unset", async () => {
    const signupRes = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Mail User", email: `mail.${Date.now()}@example.com`, password: "harbor-49-ok" }),
    }));
    expect(signupRes.status).toBe(201);
    const body = (await signupRes.json()) as { verificationEmailSent: boolean; message: string };
    expect(body.verificationEmailSent).toBe(false);
    expect(body.message.toLowerCase()).toContain("could not be sent");
    expect(body.message.toLowerCase()).not.toContain("check your email");

    const resend = await route(new Request("https://www.cvgulfpro.com/api/auth/resend-verification", {
      method: "POST",
      headers: { cookie: cookies(signupRes) },
    }));
    expect(resend.status).toBe(503);
    const resendBody = (await resend.json()) as { sent: boolean; message: string };
    expect(resendBody.sent).toBe(false);
    expect(resendBody.message.toLowerCase()).toContain("could not be sent");
  });

  it("redirects browser verification links to login", async () => {
    const email = `verify.html.${Date.now()}@example.com`;
    await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Verify Html", email, password: "harbor-49-ok" }),
    }));
    const token = peekVerificationTokenForTests(email)!;
    const verified = await route(new Request(`https://www.cvgulfpro.com/api/auth/verify?token=${encodeURIComponent(token)}`, {
      headers: { accept: "text/html" },
    }));
    expect(verified.status).toBe(302);
    expect(verified.headers.get("location")).toBe("/login?verified=1");

    const failed = await route(new Request("https://www.cvgulfpro.com/api/auth/verify?token=bad", {
      headers: { accept: "text/html" },
    }));
    expect(failed.status).toBe(302);
    expect(failed.headers.get("location")).toBe("/login?verify=invalid");
  });

  it("polls PayNow on pending status and unlocks only after hash, reference, and amount checks", async () => {
    process.env.PAYNOW_INTEGRATION_ID = "999";
    process.env.PAYNOW_INTEGRATION_KEY = KEY;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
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
        const fields: Record<string, string> = { status: "Paid", amount: "13.35", reference: "" };
        fields.hash = hashFields(fields);
        return new Response(new URLSearchParams(fields).toString());
      }
      return originalFetch(input);
    }) as typeof fetch;

    const { cookie } = await signup(`poll.${Date.now()}@example.com`);
    const init = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    }));
    const { reference } = (await init.json()) as { reference: string };
    const status = await route(new Request(`https://www.cvgulfpro.com/api/payments/paynow/status?reference=${reference}`, {
      headers: { cookie },
    }));
    expect(status.status).toBe(200);
    const body = (await status.json()) as { status: string; paid: boolean };
    expect(body.status).toBe("paid");
    expect(body.paid).toBe(true);
  });

  it("rejects membership webhooks with a missing amount and non-PayNow poll URLs", async () => {
    process.env.PAYNOW_INTEGRATION_ID = "999";
    process.env.PAYNOW_INTEGRATION_KEY = KEY;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("initiatetransaction")) {
        const fields: Record<string, string> = {
          status: "Ok",
          browserurl: "https://www.paynow.co.zw/interface/browse",
          pollurl: "https://evil.example/poll",
        };
        fields.hash = hashFields(fields);
        return new Response(new URLSearchParams(fields).toString());
      }
      return originalFetch(input);
    }) as typeof fetch;
    const { cookie } = await signup(`amount.${Date.now()}@example.com`);
    const init = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    }));
    expect(init.status).toBe(502);

    expect(isPaynowPollUrl("https://www.paynow.co.zw/interface/poll")).toBe(true);
    expect(isPaynowPollUrl("https://evil.example/poll")).toBe(false);

    const missingAmount = { reference: "CVGP-MISSING", status: "Paid" };
    const webhook = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...missingAmount, hash: hashFields(missingAmount) }),
    }));
    expect(webhook.status).toBe(400);
  });

  it("accepts form-encoded add-on webhooks and refuses a missing amount", async () => {
    process.env.PAYNOW_INTEGRATION_ID = "999";
    process.env.PAYNOW_INTEGRATION_KEY = KEY;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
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
      return originalFetch(input);
    }) as typeof fetch;

    const { cookie } = await signup(`addon.form.${Date.now()}@example.com`);
    const init = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ addonType: "credit_pack_25" }),
    }));
    const { reference } = (await init.json()) as { reference: string };
    const paidFields = { reference, status: "Paid", amount: "7.90" };
    const paid = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/webhook", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...paidFields, hash: hashFields(paidFields) }).toString(),
    }));
    expect(paid.status).toBe(200);

    const missing = { reference, status: "Paid" };
    const refused = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/webhook", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ ...missing, hash: hashFields(missing) }).toString(),
    }));
    expect(refused.status).toBe(400);
  });

  it("refuses cron requests when CRON_SECRET is unset", async () => {
    const alerts = await route(new Request("https://www.cvgulfpro.com/api/cron/job-alerts"));
    expect(alerts.status).toBe(503);
    const facts = await route(new Request("https://www.cvgulfpro.com/api/cron/verify-guide-facts"));
    expect(facts.status).toBe(503);
    const cleanup = await route(new Request("https://www.cvgulfpro.com/api/cron/cleanup-recordings"));
    expect(cleanup.status).toBe(503);
  });

  it("rejects foreign vercel.app origins and allows this project's preview host", async () => {
    process.env.FF_USAGE_LIMITS = "true";
    const foreign = await route(new Request("https://www.cvgulfpro.com/api/cv/draft", {
      method: "POST",
      headers: { origin: "https://evil-app.vercel.app", "content-type": "application/json" },
      body: JSON.stringify({}),
    }));
    expect(foreign.status).toBe(403);

    const preview = await route(new Request("https://www.cvgulfpro.com/api/cv/draft", {
      method: "POST",
      headers: { origin: "https://uae-cv-generator-git-audit-shermans-projects-b4128496.vercel.app", "content-type": "application/json" },
      body: JSON.stringify({}),
    }));
    expect(preview.status).not.toBe(403);
    delete process.env.FF_USAGE_LIMITS;
  });

  it("publishes privacy and refund pages without a draft banner and documents the 14-day guarantee", () => {
    const privacy = readFileSync(new URL("../src/components/LegalPages.tsx", import.meta.url), "utf8");
    const terms = readFileSync(new URL("../src/components/Terms.tsx", import.meta.url), "utf8");
    const refund = legalCopy("en");
    const refundAr = legalCopy("ar");
    expect(privacy).not.toContain("DraftBanner");
    expect(privacy).not.toContain("copy.draft");
    expect(terms).not.toContain("DraftBanner");
    expect(refund.refundBody).toContain("14-day money-back guarantee, no questions asked");
    expect(refundAr.refundBody).toContain("١٤ يومًا");
    expect(faqCopy("en").items.some((item) => item.a.includes("14-day money-back guarantee"))).toBe(true);
    expect(faqCopy("ar").items.some((item) => item.a.includes("١٤ يومًا"))).toBe(true);
    expect(landingCopy("en").pricingItems.join(" ")).toContain("coming soon");
    expect(landingCopy("ar").pricingItems.join(" ")).toContain("قريبًا");
    expect(coverCopy("en").signIn).toBe("Sign in free to generate your cover letter");
    const app = readFileSync(new URL("../src/App.tsx", import.meta.url), "utf8");
    expect(app).toContain('path="/privacy"');
    expect(app).toContain('path="/refund"');
    expect(app).toContain("NotFoundPage");
    const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
    expect(html).toContain("https://www.cvgulfpro.com/");
    const sitemap = readFileSync(new URL("../public/sitemap.xml", import.meta.url), "utf8");
    expect(sitemap).toContain("https://www.cvgulfpro.com/");
    expect(sitemap).not.toContain("https://cvgulfpro.com/");
    const i18n = readFileSync(new URL("../src/lib/i18n.tsx", import.meta.url), "utf8");
    expect(i18n).not.toContain("pay.demo\": \"Preview unlock");
    const copy = readFileSync(new URL("../src/lib/page-copy.ts", import.meta.url), "utf8");
    expect(copy).not.toContain("unlock files on this device");
  });
});
