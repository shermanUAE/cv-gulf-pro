import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markEmailVerifiedForTests, resetAuthStoreForTests } from "../server/auth.js";
import { resetRateLimitMemoryForTests, setRedisOutageForTests } from "../server/ratelimit.js";
import { route } from "../server/router.js";

function cookies(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

describe("Task 8 — fail-closed guard and Turnstile wiring", () => {
  beforeEach(() => {
    process.env.SESSION_SECRET = "test-session-secret-value-32chars!!";
    resetAuthStoreForTests();
    resetRateLimitMemoryForTests();
    delete process.env.FF_USAGE_LIMITS;
    delete process.env.FF_BOT_PROTECTION;
  });

  afterEach(() => {
    setRedisOutageForTests(false);
    delete process.env.FF_USAGE_LIMITS;
    delete process.env.FF_BOT_PROTECTION;
  });

  it("fails closed on AI routes when the guard or Redis errors", async () => {
    process.env.FF_USAGE_LIMITS = "true";
    const email = `guard.${Date.now()}@example.com`;
    const signup = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Guard User", email, password: "harbor-49-ok" }),
    }));
    const cookie = cookies(signup);
    await markEmailVerifiedForTests(email);
    setRedisOutageForTests(true);
    const draft = await route(new Request("https://www.cvgulfpro.com/api/cv/draft", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({}),
    }));
    expect(draft.status).toBe(503);
    const body = (await draft.json()) as { code: string };
    expect(["redis_unavailable", "guard_failed"]).toContain(body.code);
    expect(body.code).not.toBe("missing_key");
  });

  it("requires Turnstile on protected auth and AI flows when both flags are on", async () => {
    process.env.FF_USAGE_LIMITS = "true";
    process.env.FF_BOT_PROTECTION = "true";
    const email = `bot.${Date.now()}@example.com`;

    const missing = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Bot User", email, password: "harbor-49-ok" }),
    }));
    expect(missing.status).toBe(403);

    const signup = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json", "x-turnstile-token": "valid-turnstile-token-task8" },
      body: JSON.stringify({ name: "Bot User", email, password: "harbor-49-ok" }),
    }));
    expect(signup.status).toBe(201);
    const cookie = cookies(signup);

    const aiMissing = await route(new Request("https://www.cvgulfpro.com/api/cv/draft", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({}),
    }));
    expect(aiMissing.status).toBe(403);

    const ai = await route(new Request("https://www.cvgulfpro.com/api/cv/draft", {
      method: "POST",
      headers: { cookie, "content-type": "application/json", "x-turnstile-token": "valid-turnstile-token-task8-ai" },
      body: JSON.stringify({}),
    }));
    expect(ai.status).not.toBe(403);

    const client = readFileSync(new URL("../src/lib/ai-client.ts", import.meta.url), "utf8");
    const session = readFileSync(new URL("../src/lib/session.tsx", import.meta.url), "utf8");
    const interview = readFileSync(new URL("../src/components/MockInterview.tsx", import.meta.url), "utf8");
    expect(client).toContain("turnstileHeaders");
    expect(session).toContain("turnstileHeaders");
    expect(interview).toContain("turnstileHeaders");
  });
});
