import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markEmailVerifiedForTests, resetAuthStoreForTests } from "../server/auth.js";
import { computePaynowHash, resetPaynowStoreForTests } from "../server/payments-paynow.js";
import { route } from "../server/router.js";
import { resetUsageStoreForTests } from "../server/usage.js";

const KEY = "paynow-integration-key-for-tests";
const originalFetch = globalThis.fetch;

function cookies(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

describe("Task 7 — payment return reads server state", () => {
  beforeEach(() => {
    process.env.SESSION_SECRET = "test-session-secret-value-32chars!!";
    process.env.PAYNOW_INTEGRATION_ID = "999";
    process.env.PAYNOW_INTEGRATION_KEY = KEY;
    resetAuthStoreForTests();
    resetPaynowStoreForTests();
    resetUsageStoreForTests();
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes("initiatetransaction")) {
        const fields: Record<string, string> = { status: "Ok", browserurl: "https://www.paynow.co.zw/interface/browse", pollurl: "https://www.paynow.co.zw/interface/poll" };
        fields.hash = computePaynowHash(fields, KEY);
        return new Response(new URLSearchParams(fields).toString());
      }
      if (url.includes("/poll")) {
        const fields: Record<string, string> = { status: "Created", amount: "13.35" };
        fields.hash = computePaynowHash(fields, KEY);
        return new Response(new URLSearchParams(fields).toString());
      }
      return originalFetch(input);
    }) as typeof fetch;
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    delete process.env.PAYNOW_INTEGRATION_ID;
    delete process.env.PAYNOW_INTEGRATION_KEY;
  });

  it("returns pending from the stored record and never unlocks from URL flags", async () => {
    const email = `return.${Date.now()}@example.com`;
    const signup = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Return User", email, password: "harbor-49-ok" }),
    }));
    const cookie = cookies(signup);
    await markEmailVerifiedForTests(email);
    const init = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/initiate", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    }));
    const { reference } = (await init.json()) as { reference: string };

    const pending = await route(new Request(`https://www.cvgulfpro.com/api/payments/paynow/status?reference=${reference}&unlocked=true&paid=true&status=paid`, {
      headers: { cookie },
    }));
    expect(pending.status).toBe(200);
    const pendingBody = (await pending.json()) as { status: string; unlocked: boolean; source: string };
    expect(pendingBody.status).toBe("pending");
    expect(pendingBody.unlocked).toBe(false);
    expect(pendingBody.source).toBe("server_record");

    const me = await route(new Request("https://www.cvgulfpro.com/dashboard?payment=return&unlocked=true&status=paid", { headers: { cookie } }));
    expect(me.status).toBe(404);

    const session = await route(new Request("https://www.cvgulfpro.com/api/auth/me", { headers: { cookie } }));
    expect(((await session.json()) as { user: { unlocked: boolean } }).user.unlocked).toBe(false);

    const dashboard = readFileSync(new URL("../src/components/Dashboard.tsx", import.meta.url), "utf8");
    expect(dashboard).toContain("/api/payments/paynow/status");
    expect(dashboard).toContain("pendingBody");
    const copy = readFileSync(new URL("../src/lib/ui-copy.ts", import.meta.url), "utf8");
    expect(copy).toContain("does not unlock access from the return URL");
    expect(dashboard).toContain("support@cvgulfpro.com");
  });
});
