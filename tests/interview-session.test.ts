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

const base = { industry: "Finance", role: "Analyst", level: "Mid-Career", language: "en" };
const items = [
  { kind: "main", question: "Tell me about a result you owned.", answer: "I led a monthly close for a Dubai team and cut the cycle by two days." },
];

function scorePayload() {
  return JSON.stringify({
    overallScore: 70,
    band: "Strong",
    strengths: ["Clear structure", "Named the Dubai team", "Gave a result"],
    fixes: ["Add numbers", "Use STAR", "Tie to the role"],
    practicePlan: "Rewrite the close story with a baseline.",
    questions: [{
      question: items[0]!.question,
      answer: items[0]!.answer,
      wordCount: 16,
      shortAnswer: false,
      scores: { relevance: 7, structure: 7, specificity: 7, communication: 7, roleFit: 7 },
      strong: "You named the monthly close.",
      missing: "The baseline is missing.",
      modelAnswer: items[0]!.answer,
    }],
  });
}

describe("Task 2 — one interview allowance per session", () => {
  beforeEach(() => {
    process.env.FF_USAGE_LIMITS = "true";
    process.env.SESSION_SECRET = "test-session-secret-value-32chars!!";
    resetAuthStoreForTests();
    resetUsageStoreForTests();
    resetRateLimitMemoryForTests();
    resetInterviewSessionsForTests();
    setGrokJsonForTests(async (system) => {
      if (system.includes("hiring panel") || system.includes("SHORT-ANSWER RULE")) return scorePayload();
      if (system.includes("adaptive follow-up")) return JSON.stringify({ askFollowUp: true, followUp: "What changed in the process?" });
      return JSON.stringify({
        greeting: "Welcome. I am David Mercer, an AI interviewer.",
        questions: [
          "Introduce yourself.",
          "Tell me about a result you owned.",
          "Which skill matters most?",
          "Describe a stakeholder challenge.",
          "How do you prioritise?",
          "What matters in the UAE workplace?",
          "Tell me about a setback.",
          "Why should we hire you?",
        ],
      });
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

    const first = await interview(jar, { action: "start", ...base });
    expect(first.status).toBe(200);
    const opened = (await first.json()) as { greeting: string; questions: string[]; sessionId: string; elapsedSeconds: number };
    expect(opened.sessionId).toBeTruthy();
    expect(opened.questions).toHaveLength(8);
    expect(opened.elapsedSeconds).toBeGreaterThanOrEqual(0);

    const follow = await interview(jar, {
      action: "followup",
      ...base,
      sessionId: opened.sessionId,
      question: opened.questions[1],
      answer: items[0]!.answer,
    });
    expect(follow.status).toBe(200);

    const score = await interview(jar, {
      action: "evaluate",
      ...base,
      sessionId: opened.sessionId,
      items,
    });
    expect(score.status).toBe(200);
    const card = (await score.json()) as { questions: { answer: string }[] };
    expect(card.questions[0]!.answer).toBe(items[0]!.answer);

    const usage = await getOrCreateUserUsage(user.id, email);
    expect(usage.counters.mock_interview).toBe(1);
    expect(await getDailyCounter("ai_daily_cv_cover", user.id)).toBe(0);

    const again = await interview(jar, { action: "start", ...base });
    expect(again.status).toBe(402);

    await unlockExtraMockInterview(user.id, email);
    const extra = await interview(jar, { action: "start", ...base });
    expect(extra.status).toBe(200);
    expect((await getOrCreateUserUsage(user.id, email)).counters.mock_interview).toBe(2);
  });

  it("prevents two simultaneous starts from sharing one allowance", async () => {
    const email = `interview.race.${Date.now()}@example.com`;
    const { jar, user } = await paidMember(email);
    const [a, b] = await Promise.all([
      interview(jar, { action: "start", ...base }),
      interview(jar, { action: "start", ...base }),
    ]);
    const statuses = [a.status, b.status].sort();
    expect(statuses).toEqual([200, 402]);
    expect((await getOrCreateUserUsage(user.id, email)).counters.mock_interview).toBe(1);
  });

  it("counts follow-up and scoring calls against the same session allowance", async () => {
    const email = `interview.follow.${Date.now()}@example.com`;
    const { jar, user } = await paidMember(email);
    const first = await interview(jar, { action: "start", ...base });
    const opened = (await first.json()) as { sessionId: string };
    await interview(jar, { action: "followup", ...base, sessionId: opened.sessionId, question: "Q1", answer: items[0]!.answer });
    await interview(jar, { action: "followup", ...base, sessionId: opened.sessionId, question: "Q2", answer: items[0]!.answer });
    expect((await getOrCreateUserUsage(user.id, email)).counters.mock_interview).toBe(1);
  });

  it("enforces the 40-turn cap, 45-minute expiry, and scorecard fallback retry", async () => {
    const email = `interview.caps.${Date.now()}@example.com`;
    const { jar } = await paidMember(email);
    const first = await interview(jar, { action: "start", ...base });
    const opened = (await first.json()) as { sessionId: string; elapsedSeconds: number };
    expect(first.status).toBe(200);
    expect(opened.elapsedSeconds).toBeLessThan(5);

    await setInterviewTurnCountForTests(opened.sessionId, 40);
    const capped = await interview(jar, {
      action: "followup",
      ...base,
      sessionId: opened.sessionId,
      question: "One more",
      answer: "One more answer after the cap.",
    });
    expect(capped.status).toBe(429);

    await expireInterviewSessionForTests(opened.sessionId, Date.now() - 46 * 60 * 1000);
    const expired = await interview(jar, {
      action: "evaluate",
      ...base,
      sessionId: opened.sessionId,
      items,
    });
    expect(expired.status).toBe(410);

    const email2 = `interview.retry.${Date.now()}@example.com`;
    const member2 = await paidMember(email2);
    setGrokJsonForTests(async (system) => {
      if (system.includes("hiring panel") || system.includes("SHORT-ANSWER RULE")) throw new Error("score failed");
      return JSON.stringify({
        greeting: "Welcome.",
        questions: ["Q1 role?", "Q2 result?", "Q3 skill?", "Q4 team?", "Q5 time?", "Q6 UAE?", "Q7 setback?", "Q8 why you?"],
      });
    });
    const start = await interview(member2.jar, { action: "start", ...base });
    const session = (await start.json()) as { sessionId: string };
    const fallback = await interview(member2.jar, {
      action: "evaluate",
      ...base,
      sessionId: session.sessionId,
      items,
    });
    expect(fallback.status).toBe(200);
    const card = (await fallback.json()) as { questions: { answer: string }[] };
    expect(card.questions[0]!.answer).toBe(items[0]!.answer);
    const secondScore = await interview(member2.jar, {
      action: "evaluate",
      ...base,
      sessionId: session.sessionId,
      items,
    });
    expect(secondScore.status).toBe(409);
  });

  it("keeps premium voice off by default", async () => {
    delete process.env.FF_PREMIUM_INTERVIEW_VOICE;
    const email = `interview.tts.${Date.now()}@example.com`;
    const { jar } = await paidMember(email);
    const start = await interview(jar, { action: "start", ...base });
    const opened = (await start.json()) as { sessionId: string; premiumVoice: boolean };
    expect(opened.premiumVoice).toBe(false);
    const tts = await interview(jar, { action: "tts", ...base, sessionId: opened.sessionId, text: "Hello" });
    expect(tts.status).toBe(404);
  });
});
