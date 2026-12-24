import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { markAccountUnlockedByEmail, markEmailVerifiedForTests, resetAuthStoreForTests } from "../server/auth.js";
import { setGrokJsonForTests } from "../server/grok.js";
import {
  expireInterviewSessionForTests,
  resetInterviewSessionsForTests,
  setInterviewTurnCountForTests,
} from "../server/interview-session.js";
import { resetRateLimitMemoryForTests, getDailyCounter } from "../server/ratelimit.js";
import { route } from "../server/router.js";
import { getOrCreateUserUsage, resetUsageStoreForTests, unlockExtraMockInterview } from "../server/usage.js";

function cookies(response: Response) {
  return response.headers.getSetCookie().map((cookie) => cookie.split(";")[0]).join("; ");
}

async function paidMember(email: string) {
  const signup = await route(new Request("https://www.cvgulfpro.com/api/auth/signup", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name: "Interview Member", email, password: "harbor-49-ok" }),
  }));
  const jar = cookies(signup);
  const me = await route(new Request("https://www.cvgulfpro.com/api/auth/me", { headers: { cookie: jar } }));
  const user = ((await me.json()) as { user: { id: string; email: string } }).user;
  await markEmailVerifiedForTests(email);
  await markAccountUnlockedByEmail(email, "TEST-UNLOCK");
  return { jar, user };
}

async function interview(cookie: string, body: Record<string, unknown>) {
  return route(new Request("https://www.cvgulfpro.com/api/mock-interview", {
    method: "POST",
    headers: { "content-type": "application/json", cookie },
    body: JSON.stringify(body),
  }));
}

const base = { industry: "Finance", role: "Analyst", level: "Mid-Career" };

describe("Task 2 — one interview allowance per session", () => {
  beforeEach(() => {
    process.env.FF_USAGE_LIMITS = "true";
    process.env.SESSION_SECRET = "test-session-secret-value-32chars!!";
    resetAuthStoreForTests();
    resetUsageStoreForTests();
    resetRateLimitMemoryForTests();
    resetInterviewSessionsForTests();
    setGrokJsonForTests(async (system, user) => {
      if (system.includes("hiring panel") || user.includes("Transcript:")) {
        return JSON.stringify({
          overallScore: 70,
          verdict: "Promising — Needs Polish",
          scores: { communication: 70, starEvidence: 68, industryDepth: 72, uaeReadiness: 71 },
          strengths: ["Clear structure"],
          improvements: ["Add numbers"],
          nextSteps: ["Practise STAR"],
        });
      }
      return JSON.stringify({ reply: "Welcome. Tell me about a result you owned in your last role." });
    });
  });

  afterEach(() => {
    delete process.env.FF_USAGE_LIMITS;
    setGrokJsonForTests(null);
    resetInterviewSessionsForTests();
  });

  it("lets one member finish greeting, answers, and a scorecard on exactly one allowance", async () => {
    const email = `interview.one.${Date.now()}@example.com`;
    const { jar, user } = await paidMember(email);

    const first = await interview(jar, { action: "turn", ...base, elapsedSeconds: 0, messages: [] });
    expect(first.status).toBe(200);
    const opened = (await first.json()) as { reply: string; sessionId: string; elapsedSeconds: number };
    expect(opened.sessionId).toBeTruthy();
    expect(opened.elapsedSeconds).toBeGreaterThanOrEqual(0);

    const second = await interview(jar, {
      action: "turn",
      ...base,
      sessionId: opened.sessionId,
      elapsedSeconds: 0,
      messages: [
        { role: "interviewer", text: opened.reply },
        { role: "candidate", text: "I led a monthly close for a Dubai team and cut the cycle by two days." },
      ],
    });
    expect(second.status).toBe(200);

    const third = await interview(jar, {
      action: "turn",
      ...base,
      sessionId: opened.sessionId,
      messages: [
        { role: "interviewer", text: opened.reply },
        { role: "candidate", text: "I led a monthly close for a Dubai team and cut the cycle by two days." },
        { role: "interviewer", text: "What changed in the process?" },
        { role: "candidate", text: "I moved reconciliations earlier and added a reviewer checklist for the analysts." },
      ],
    });
    expect(third.status).toBe(200);

    const score = await interview(jar, {
      action: "evaluate",
      ...base,
      sessionId: opened.sessionId,
      elapsedSeconds: 12,
      messages: [
        { role: "interviewer", text: opened.reply },
        { role: "candidate", text: "I led a monthly close for a Dubai team and cut the cycle by two days." },
      ],
    });
    expect(score.status).toBe(200);

    const usage = await getOrCreateUserUsage(user.id, email);
    expect(usage.counters.mock_interview).toBe(1);
    expect(await getDailyCounter("ai_daily_cv_cover", user.id)).toBe(0);

    const again = await interview(jar, { action: "turn", ...base, messages: [] });
    expect(again.status).toBe(402);

    await unlockExtraMockInterview(user.id, email);
    const extra = await interview(jar, { action: "turn", ...base, messages: [] });
    expect(extra.status).toBe(200);
    expect((await getOrCreateUserUsage(user.id, email)).counters.mock_interview).toBe(2);
  });

  it("prevents two simultaneous starts from sharing one allowance", async () => {
    const email = `interview.race.${Date.now()}@example.com`;
    const { jar, user } = await paidMember(email);
    const [a, b] = await Promise.all([
      interview(jar, { action: "turn", ...base, messages: [] }),
      interview(jar, { action: "turn", ...base, messages: [] }),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 402]);
    expect((await getOrCreateUserUsage(user.id, email)).counters.mock_interview).toBe(1);
  });

  it("enforces the 40-turn cap, 15-minute expiry, server-side timing, and scorecard retry", async () => {
    const email = `interview.caps.${Date.now()}@example.com`;
    const { jar } = await paidMember(email);
    let capturedElapsed = "";
    setGrokJsonForTests(async (system, user) => {
      capturedElapsed = user;
      if (system.includes("hiring panel") || user.includes("Transcript:")) {
        throw new Error("score failed");
      }
      return JSON.stringify({ reply: "Thanks. What would you do in the first 90 days?" });
    });

    const first = await interview(jar, { action: "turn", ...base, elapsedSeconds: 0, messages: [] });
    const opened = (await first.json()) as { sessionId: string; elapsedSeconds: number };
    expect(first.status).toBe(200);
    expect(capturedElapsed).toContain("Seconds remaining");
    expect(opened.elapsedSeconds).toBeLessThan(5);

    await setInterviewTurnCountForTests(opened.sessionId, 40);
    const capped = await interview(jar, {
      action: "turn",
      ...base,
      sessionId: opened.sessionId,
      messages: [{ role: "candidate", text: "One more answer after the cap." }],
    });
    expect(capped.status).toBe(429);

    await expireInterviewSessionForTests(opened.sessionId, Date.now() - 16 * 60 * 1000);
    const expired = await interview(jar, {
      action: "evaluate",
      ...base,
      sessionId: opened.sessionId,
      messages: [{ role: "candidate", text: "Trying to score an expired session now." }],
    });
    expect(expired.status).toBe(410);

    const email2 = `interview.retry.${Date.now()}@example.com`;
    const member2 = await paidMember(email2);
    setGrokJsonForTests(async (system, user) => {
      if (system.includes("hiring panel") || user.includes("Transcript:")) {
        throw new Error("score failed");
      }
      return JSON.stringify({ reply: "Walk me through a recent result." });
    });
    const start = await interview(member2.jar, { action: "turn", ...base, messages: [] });
    const session = (await start.json()) as { sessionId: string; reply: string };
    const failed = await interview(member2.jar, {
      action: "evaluate",
      ...base,
      sessionId: session.sessionId,
      messages: [
        { role: "interviewer", text: session.reply },
        { role: "candidate", text: "I owned a client portfolio and improved retention with weekly reviews." },
      ],
    });
    expect(failed.status).toBe(500);

    setGrokJsonForTests(async () => JSON.stringify({
      overallScore: 74,
      verdict: "Promising — Needs Polish",
      scores: { communication: 74, starEvidence: 70, industryDepth: 73, uaeReadiness: 76 },
      strengths: ["Specific example"],
      improvements: ["Add a metric"],
      nextSteps: ["Practise STAR"],
    }));
    const retry = await interview(member2.jar, {
      action: "evaluate",
      ...base,
      sessionId: session.sessionId,
      messages: [
        { role: "interviewer", text: session.reply },
        { role: "candidate", text: "I owned a client portfolio and improved retention with weekly reviews." },
      ],
    });
    expect(retry.status).toBe(200);
    const secondScore = await interview(member2.jar, {
      action: "evaluate",
      ...base,
      sessionId: session.sessionId,
      messages: [
        { role: "interviewer", text: session.reply },
        { role: "candidate", text: "I owned a client portfolio and improved retention with weekly reviews." },
      ],
    });
    expect(secondScore.status).toBe(409);
  });
});
