import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markEmailVerifiedForTests, resetAuthStoreForTests } from "../server/auth.js";
import { computePaynowHash, resetPaynowStoreForTests } from "../server/payments-paynow.js";
import { resetRateLimitMemoryForTests } from "../server/ratelimit.js";
import { route } from "../server/router.js";
import { resetUsageStoreForTests } from "../server/usage.js";

const KEY = "paynow-integration-key-for-tests";
const originalFetch = globalThis.fetch;

function cookies(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

async function signup(email: string) {
  const res = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Pay Member", email, password: "harbor-49-ok" }),
  }));
  const emailAddress = email;
  await markEmailVerifiedForTests(emailAddress);
  return cookies(res);
}

function hashFields(fields: Record<string, string>) {
  return computePaynowHash(fields, KEY);
}

function mockPaynow(options: { amount: string; initiationHash?: "good" | "bad"; pollStatus?: string; pollAmount?: string }) {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("initiatetransaction")) {
      const fields: Record<string, string> = {
        status: "Ok",
        browserurl: "https://www.paynow.co.zw/interface/browse",
        pollurl: "https://www.paynow.co.zw/interface/poll",
      };
      fields.hash = options.initiationHash === "bad" ? "DEADBEEF" : hashFields(fields);
      return new Response(new URLSearchParams(fields).toString());
    }
    if (url.includes("/poll")) {
      const fields: Record<string, string> = {
        status: options.pollStatus ?? "Paid",
        amount: options.pollAmount ?? options.amount,
      };
      fields.hash = hashFields(fields);
      return new Response(new URLSearchParams(fields).toString());
    }
    return originalFetch(input);
  }) as typeof fetch;
}

describe("Task 3 — USD charge amount and payment verification", () => {
  beforeEach(() => {
    process.env.SESSION_SECRET = "test-session-secret-value-32chars!!";
    process.env.PAYNOW_INTEGRATION_ID = "999";
    process.env.PAYNOW_INTEGRATION_KEY = KEY;
    resetAuthStoreForTests();
    resetUsageStoreForTests();
    resetPaynowStoreForTests();
    resetRateLimitMemoryForTests();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.PAYNOW_INTEGRATION_ID;
    delete process.env.PAYNOW_INTEGRATION_KEY;
  });

  it("charges membership as USD 13.35 and rejects bad initiation hashes", async () => {
    mockPaynow({ amount: "13.35" });
    const cookie = await signup(`pay.member.${Date.now()}@example.com`);
    const init = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    }));
    expect(init.status).toBe(200);
    const body = (await init.json()) as { amount: string; currency: string; chargeLabel: string };
    expect(body.amount).toBe("13.35");
    expect(body.currency).toBe("USD");
    expect(body.chargeLabel).toBe("AED 49 (charged as USD 13.35)");

    mockPaynow({ amount: "13.35", initiationHash: "bad" });
    const bad = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    }));
    expect(bad.status).toBe(502);
  });

  it("rejects membership webhook amount mismatch, unknown reference, bad hash, failed poll, and treats repeats as idempotent", async () => {
    mockPaynow({ amount: "13.35" });
    const email = `pay.web.${Date.now()}@example.com`;
    const cookie = await signup(email);
    const init = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    }));
    const { reference } = (await init.json()) as { reference: string };

    const badHash = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reference, status: "Paid", amount: "13.35", hash: "00" }),
    }));
    expect(badHash.status).toBe(403);

    const unknownFields = { reference: "CVGP-UNKNOWN", status: "Paid", amount: "13.35" };
    const unknown = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...unknownFields, hash: hashFields(unknownFields) }),
    }));
    expect(unknown.status).toBe(404);

    const wrongAmount = { reference, status: "Paid", amount: "49.00" };
    const mismatch = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...wrongAmount, hash: hashFields(wrongAmount) }),
    }));
    expect(mismatch.status).toBe(409);

    mockPaynow({ amount: "13.35", pollStatus: "Created" });
    const paidFields = { reference, status: "Paid", amount: "13.35" };
    const pollFail = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...paidFields, hash: hashFields(paidFields) }),
    }));
    expect(pollFail.status).toBe(409);
    const mePending = await route(new Request("https://www.cvgulfpro.com/api/auth/me", { headers: { cookie } }));
    expect(((await mePending.json()) as { user: { unlocked: boolean } }).user.unlocked).toBe(false);

    mockPaynow({ amount: "13.35" });
    const paid = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...paidFields, hash: hashFields(paidFields) }),
    }));
    expect(paid.status).toBe(200);
    const mePaid = await route(new Request("https://www.cvgulfpro.com/api/auth/me", { headers: { cookie } }));
    expect(((await mePaid.json()) as { user: { unlocked: boolean } }).user.unlocked).toBe(true);

    const repeat = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...paidFields, hash: hashFields(paidFields) }),
    }));
    expect(repeat.status).toBe(200);
    expect(((await repeat.json()) as { idempotentDuplicate?: boolean }).idempotentDuplicate).toBe(true);
  });

  it("applies the same verification checks to add-on payments", async () => {
    mockPaynow({ amount: "7.90" });
    const cookie = await signup(`pay.addon.${Date.now()}@example.com`);
    const init = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ addonType: "credit_pack_25" }),
    }));
    expect(init.status).toBe(200);
    const { reference, amount } = (await init.json()) as { reference: string; amount: string };
    expect(amount).toBe("7.90");

    mockPaynow({ amount: "7.90", initiationHash: "bad" });
    const badInit = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ addonType: "extra_mock_interview" }),
    }));
    expect(badInit.status).toBe(502);

    const badHash = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ reference, status: "Paid", amount: "7.90", hash: "00BADHASH00000000" }),
    }));
    expect(badHash.status).toBe(403);

    const unknown = { reference: "CVGP-ADDON-MISSING", status: "Paid", amount: "7.90" };
    const missing = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...unknown, hash: hashFields(unknown) }),
    }));
    expect(missing.status).toBe(404);

    const wrong = { reference, status: "Paid", amount: "29.00" };
    const mismatch = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...wrong, hash: hashFields(wrong) }),
    }));
    expect(mismatch.status).toBe(409);

    mockPaynow({ amount: "7.90", pollStatus: "Created" });
    const paidFields = { reference, status: "Paid", amount: "7.90" };
    const pollFail = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...paidFields, hash: hashFields(paidFields) }),
    }));
    expect(pollFail.status).toBe(409);

    mockPaynow({ amount: "7.90" });
    const paid = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...paidFields, hash: hashFields(paidFields) }),
    }));
    expect(paid.status).toBe(200);

    const repeat = await route(new Request("https://www.cvgulfpro.com/api/payments/addon/webhook", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...paidFields, hash: hashFields(paidFields) }),
    }));
    expect(((await repeat.json()) as { idempotentDuplicate?: boolean }).idempotentDuplicate).toBe(true);
  });
});
