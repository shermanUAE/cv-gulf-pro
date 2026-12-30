import { z } from "zod";
// David Mercer is an AI interviewer presenting as a Senior Hiring Director.
import { AiError } from "../src/lib/ai-schemas.js";
import { readCurrentUser } from "./auth.js";
import { grokJson, grokStructuredJson } from "./grok.js";
import { json } from "./http.js";
import {
  FOLLOW_UP_CAP,
  InterviewItemSchema,
  InterviewLevel,
  MAIN_QUESTION_COUNT,
  QuestionsSchema,
  ScorecardSchema,
  buildFollowUpPrompt,
  buildQuestionPrompt,
  buildScorePrompt,
  fallbackFollowUp,
  fallbackQuestions,
  fallbackScorecard,
  parseAndGroundScorecard,
  parseFollowUp,
  parseQuestions,
  type InterviewContext,
  type InterviewItem,
} from "./interview-engine.js";
import {
  abandonInterviewSession,
  beginScorecard,
  completeScorecard,
  recordFollowUp,
  recordInterviewTurn,
  requireInterviewSession,
  sessionElapsedSeconds,
  startInterviewSession,
} from "./interview-session.js";
import { premiumInterviewVoiceEnabled, synthesizePremiumInterviewVoice } from "./interview-tts.js";

const Base = z.object({
  industry: z.string().trim().min(2).max(120),
  role: z.string().trim().max(120).default(""),
  level: InterviewLevel.default("Mid-Career"),
  language: z.enum(["en", "ar"]).default("en"),
  cvSummary: z.string().max(4000).default(""),
  sessionId: z.string().trim().min(8).max(80).optional(),
});

const Body = z.discriminatedUnion("action", [
  Base.extend({ action: z.literal("start") }),
  Base.extend({
    action: z.literal("followup"),
    question: z.string().trim().min(1).max(600),
    answer: z.string().max(4000).default(""),
  }),
  Base.extend({
    action: z.literal("evaluate"),
    items: z.array(InterviewItemSchema).min(1).max(16),
  }),
  Base.extend({
    action: z.literal("tts"),
    text: z.string().trim().min(1).max(600),
  }),
  Base.extend({
    action: z.literal("turn"),
    messages: z.array(z.object({
      role: z.enum(["interviewer", "candidate"]),
      text: z.string().trim().min(1).max(2000),
    })).max(80).default([]),
  }),
]);

const hits = new Map<string, number[]>();
function limit(key: string) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((stamp) => now - stamp < 10 * 60 * 1000);
  if (recent.length >= 80) throw new AiError(429, "rate_limit", "Too many interview requests. Please wait a few minutes and try again.");
  recent.push(now);
  hits.set(key, recent);
}

function ctxFrom(input: z.infer<typeof Base>): InterviewContext {
  return {
    industry: input.industry,
    role: input.role,
    level: input.level,
    language: input.language,
    cvSummary: input.cvSummary,
  };
}

async function generateQuestions(ctx: InterviewContext) {
  const prompt = buildQuestionPrompt(ctx);
  try {
    return await grokStructuredJson(prompt.system, prompt.user, QuestionsSchema, 1800, 0.5);
  } catch {
    try {
      const repaired = await grokJson(prompt.system, prompt.user, 1800, 0.2, { fast: true });
      return parseQuestions(repaired) ?? fallbackQuestions(ctx);
    } catch {
      return fallbackQuestions(ctx);
    }
  }
}

async function generateFollowUp(ctx: InterviewContext, question: string, answer: string, followUpsUsed: number) {
  if (followUpsUsed >= FOLLOW_UP_CAP) return { askFollowUp: false, followUp: null };
  const prompt = buildFollowUpPrompt({ ctx, question, answer, followUpsUsed });
  try {
    const raw = await grokJson(prompt.system, prompt.user, 700, 0.4, { fast: true });
    return parseFollowUp(raw, followUpsUsed) ?? fallbackFollowUp(answer, followUpsUsed, ctx.language);
  } catch {
    return fallbackFollowUp(answer, followUpsUsed, ctx.language);
  }
}

async function generateScorecard(ctx: InterviewContext, items: InterviewItem[]) {
  const prompt = buildScorePrompt(ctx, items);
  try {
    const first = await grokJson(prompt.system, prompt.user, 4000, 0.2);
    const grounded = parseAndGroundScorecard(first, items, ctx.language);
    if (grounded && ScorecardSchema.safeParse(grounded).success) return grounded;
    const repaired = await grokJson(
      prompt.system + " CRITICAL: Return ONLY valid JSON matching every required key. Keep each candidate answer exactly as given.",
      JSON.stringify({ previousInvalidOutput: first.slice(0, 2500), items }),
      4000,
      0.1,
    );
    return parseAndGroundScorecard(repaired, items, ctx.language) ?? fallbackScorecard(items, ctx.language);
  } catch {
    return fallbackScorecard(items, ctx.language);
  }
}

export async function mockInterviewRoute(request: Request) {
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);
  const user = await readCurrentUser(request);
  if (!user) return json({ error: "Sign in to use the live mock interview.", code: "unauthorized" }, 401);
  if (!user.unlocked) return json({ error: "The live mock interview is for paid members. Unlock it with 49 AED once-off lifetime access.", code: "payment_required" }, 402);
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json({ error: "Request body must be JSON.", code: "invalid" }, 400);
  }
  const parsed = Body.safeParse(body);
  if (!parsed.success) return json({ error: "Check the interview details and try again.", code: "invalid" }, 400);
  try {
    limit(user.email);
    const input = parsed.data;
    const ctx = ctxFrom(input);

    if (input.action === "tts") {
      if (!premiumInterviewVoiceEnabled()) {
        return json({ error: "Premium interview voice is not enabled.", code: "premium_voice_disabled" }, 404);
      }
      const required = await requireInterviewSession({ sessionId: input.sessionId, userId: user.id });
      if (!required.ok) return json({ error: required.message, code: required.code }, required.status);
      const audio = await synthesizePremiumInterviewVoice(input.text, input.language);
      return new Response(Buffer.from(audio.bytes), {
        status: 200,
        headers: { "content-type": audio.contentType, "cache-control": "no-store" },
      });
    }

    const starting = (input.action === "start") || (input.action === "turn" && !input.sessionId && input.messages.length === 0);
    let session;
    if (starting) {
      const started = await startInterviewSession({
        userId: user.id,
        email: user.email,
        isPaidMember: user.unlocked,
        industry: input.industry,
        role: input.role,
        level: input.level,
        language: input.language,
      });
      if (!started.ok) return json({ error: started.message, code: started.code }, started.status);
      session = started.session;
    } else {
      const required = await requireInterviewSession({ sessionId: input.sessionId, userId: user.id });
      if (!required.ok) return json({ error: required.message, code: required.code }, required.status);
      session = required.session;
    }

    const elapsedSeconds = sessionElapsedSeconds(session);

    if (input.action === "start" || input.action === "turn") {
      const turned = await recordInterviewTurn(session);
      if (!turned.ok) return json({ error: turned.message, code: turned.code }, turned.status);
      try {
        if (input.action === "turn" && input.messages.length > 0) {
          const lastCandidate = [...input.messages].reverse().find((item) => item.role === "candidate");
          const lastQuestion = [...input.messages].reverse().find((item) => item.role === "interviewer")?.text ?? "";
          const follow = await generateFollowUp(ctx, lastQuestion, lastCandidate?.text ?? "", session.followUpCount ?? 0);
          const reply = follow.askFollowUp && follow.followUp
            ? follow.followUp
            : fallbackQuestions(ctx).questions[Math.min(MAIN_QUESTION_COUNT - 1, session.turnCount - 1)]!;
          if (follow.askFollowUp) await recordFollowUp(session);
          return json({ reply, sessionId: session.id, elapsedSeconds, turnCount: session.turnCount });
        }
        const plan = await generateQuestions(ctx);
        return json({
          reply: plan.greeting,
          greeting: plan.greeting,
          questions: plan.questions,
          sessionId: session.id,
          elapsedSeconds,
          turnCount: session.turnCount,
          questionCount: MAIN_QUESTION_COUNT,
          premiumVoice: premiumInterviewVoiceEnabled(),
        });
      } catch (error) {
        if (starting) await abandonInterviewSession(session);
        throw error;
      }
    }

    if (input.action === "followup") {
      const turned = await recordInterviewTurn(session);
      if (!turned.ok) return json({ error: turned.message, code: turned.code }, turned.status);
      const follow = await generateFollowUp(ctx, input.question, input.answer, session.followUpCount ?? 0);
      if (follow.askFollowUp && follow.followUp) {
        const recorded = await recordFollowUp(session);
        if (!recorded.ok) return json({ askFollowUp: false, followUp: null, sessionId: session.id, followUpsUsed: session.followUpCount ?? 0 });
      }
      return json({
        askFollowUp: follow.askFollowUp,
        followUp: follow.followUp,
        sessionId: session.id,
        followUpsUsed: session.followUpCount ?? 0,
        elapsedSeconds,
      });
    }

    const scoring = await beginScorecard(session);
    if (!scoring.ok) return json({ error: scoring.message, code: scoring.code }, scoring.status);
    try {
      const result = await generateScorecard(ctx, input.items);
      await completeScorecard(session, true);
      return json({ ...result, sessionId: session.id, elapsedSeconds });
    } catch (error) {
      await completeScorecard(session, false);
      throw error;
    }
  } catch (error) {
    if (error instanceof AiError) return json({ error: error.code === "missing_key" ? "The live interviewer is not available right now. Please try again later." : error.message, code: error.code }, error.status);
    console.error("Mock interview failed");
    return json({ error: "The interviewer could not respond. Please try again.", code: "upstream" }, 500);
  }
}
