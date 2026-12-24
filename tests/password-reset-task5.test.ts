import { beforeEach, describe, expect, it } from "vitest";
import { expireResetTokenForTests, peekResetTokenForTests, resetAuthStoreForTests } from "../server/auth.js";
import { resetRateLimitMemoryForTests } from "../server/ratelimit.js";
import { route } from "../server/router.js";

function cookies(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

describe("Task 5 — password reset", () => {
  beforeEach(() => {
    process.env.SESSION_SECRET = "test-session-secret-value-32chars!!";
    resetAuthStoreForTests();
    resetRateLimitMemoryForTests();
  });

  it("returns the same response whether or not the account exists", async () => {
    const missing = await route(new Request("https://www.cvgulfpro.com/api/auth/forgot-password", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.10" },
      body: JSON.stringify({ email: "nobody@example.com" }),
    }));
    const email = `reset.${Date.now()}@example.com`;
    await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Reset User", email, password: "harbor-49-ok" }),
    }));
    const existing = await route(new Request("https://www.cvgulfpro.com/api/auth/forgot-password", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.11" },
      body: JSON.stringify({ email }),
    }));
    expect(missing.status).toBe(200);
    expect(existing.status).toBe(200);
    expect(await missing.json()).toEqual(await existing.json());
  });

  it("expires tokens, rejects reuse, rate-limits requests, and invalidates prior sessions", async () => {
    const email = `reset.flow.${Date.now()}@example.com`;
    const signup = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Reset User", email, password: "harbor-49-ok" }),
    }));
    const oldCookie = cookies(signup);

    await route(new Request("https://www.cvgulfpro.com/api/auth/forgot-password", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.20" },
      body: JSON.stringify({ email }),
    }));
    const expiredToken = peekResetTokenForTests()!;
    await expireResetTokenForTests(expiredToken);
    const expired = await route(new Request("https://www.cvgulfpro.com/api/auth/reset-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: expiredToken, password: "new-harbor-50" }),
    }));
    expect(expired.status).toBe(400);

    await route(new Request("https://www.cvgulfpro.com/api/auth/forgot-password", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.21" },
      body: JSON.stringify({ email }),
    }));
    const token = peekResetTokenForTests()!;
    const reset = await route(new Request("https://www.cvgulfpro.com/api/auth/reset-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, password: "new-harbor-50" }),
    }));
    expect(reset.status).toBe(200);

    const reuse = await route(new Request("https://www.cvgulfpro.com/api/auth/reset-password", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token, password: "another-harbor" }),
    }));
    expect(reuse.status).toBe(400);

    const stale = await route(new Request("https://www.cvgulfpro.com/api/auth/me", { headers: { cookie: oldCookie } }));
    expect(((await stale.json()) as { user: unknown }).user).toBeNull();

    const login = await route(new Request("https://www.cvgulfpro.com/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email, password: "new-harbor-50" }),
    }));
    expect(login.status).toBe(200);

    let lastStatus = 200;
    for (let i = 0; i < 6; i += 1) {
      const attempt = await route(new Request("https://www.cvgulfpro.com/api/auth/forgot-password", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.30" },
        body: JSON.stringify({ email: "rate@example.com" }),
      }));
      lastStatus = attempt.status;
    }
    expect(lastStatus).toBe(429);
  });
});
