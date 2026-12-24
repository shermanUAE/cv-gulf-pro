import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  markAccountUnlockedByEmail,
  peekVerificationTokenForTests,
  resetAuthStoreForTests,
} from "../server/auth.js";
import { resetPaynowStoreForTests } from "../server/payments-paynow.js";
import { route } from "../server/router.js";

function cookies(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

describe("Task 4 — email verification and account-id entitlements", () => {
  beforeEach(() => {
    process.env.SESSION_SECRET = "test-session-secret-value-32chars!!";
    resetAuthStoreForTests();
    resetPaynowStoreForTests();
  });

  afterEach(() => {
    resetAuthStoreForTests();
  });

  it("blocks checkout and email-recorded entitlements until a single-use token verifies the account", async () => {
    const email = `verify.${Date.now()}@example.com`;
    const signup = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Verify Me", email, password: "harbor-49-ok" }),
    }));
    expect(signup.status).toBe(201);
    const jar = cookies(signup);
    const token = peekVerificationTokenForTests(email);
    expect(token).toBeTruthy();

    const checkout = await route(new Request("https://www.cvgulfpro.com/api/payments/paynow/initiate", {
      method: "POST",
      headers: { cookie: jar, "content-type": "application/json" },
      body: "{}",
    }));
    expect(checkout.status).toBe(403);

    await markAccountUnlockedByEmail(email, "LEGACY-EMAIL-REF");
    const meUnverified = await route(new Request("https://www.cvgulfpro.com/api/auth/me", { headers: { cookie: jar } }));
    expect(((await meUnverified.json()) as { user: { unlocked: boolean; emailVerified: boolean } }).user).toMatchObject({
      unlocked: false,
      emailVerified: false,
    });

    const verified = await route(new Request(`https://www.cvgulfpro.com/api/auth/verify?token=${encodeURIComponent(token!)}`));
    expect(verified.status).toBe(200);
    const verifiedCookie = cookies(verified) || jar;
    const meVerified = await route(new Request("https://www.cvgulfpro.com/api/auth/me", { headers: { cookie: verifiedCookie } }));
    const user = ((await meVerified.json()) as { user: { unlocked: boolean; emailVerified: boolean } }).user;
    expect(user.emailVerified).toBe(true);
    expect(user.unlocked).toBe(true);

    const reuse = await route(new Request(`https://www.cvgulfpro.com/api/auth/verify?token=${encodeURIComponent(token!)}`));
    expect(reuse.status).toBe(400);
  });

  it("rejects an expired verification token", async () => {
    const email = `verify.exp.${Date.now()}@example.com`;
    await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Verify Me", email, password: "harbor-49-ok" }),
    }));
    const token = peekVerificationTokenForTests(email)!;
    const { expireVerificationTokenForTests } = await import("../server/auth.js");
    await expireVerificationTokenForTests(token);
    const expired = await route(new Request(`https://www.cvgulfpro.com/api/auth/verify?token=${encodeURIComponent(token)}`));
    expect(expired.status).toBe(400);
  });
});
