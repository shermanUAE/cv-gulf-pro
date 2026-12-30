import { describe, expect, it } from "vitest";
import {
  FOLLOW_UP_CAP,
  SHORT_ANSWER_WORDS,
  bandFor,
  buildFollowUpPrompt,
  buildScorePrompt,
  fallbackScorecard,
  groundScorecard,
  isShortAnswer,
  parseAndGroundScorecard,
  parseFollowUp,
  parseQuestions,
  wordCount,
  type InterviewContext,
  type InterviewItem,
} from "../server/interview-engine.js";
import { avatarMotionEnabled, mouthOpenFromBoundary, nextAvatarState, prefersReducedMotion, waveformLevel } from "../src/lib/interview-avatar";
import { mergeTranscript, recognitionLang } from "../src/lib/interview-speech";

const ctx: InterviewContext = {
  industry: "Finance",
  role: "Analyst",
  level: "Mid-Career",
  language: "en",
  cvSummary: "Analyst at a Dubai bank. Closed monthly reporting two days faster.",
};

const items: InterviewItem[] = [
  {
    kind: "main",
    question: "Tell me about a result you owned.",
    answer: "I led a monthly close for a Dubai team and cut the cycle by two days with a reviewer checklist.",
  },
  {
    kind: "followup",
    question: "What changed in the checklist?",
    answer: "Too short",
  },
];

describe("scoring prompt builder", () => {
  it("includes each exact candidate answer and the short-answer rule", () => {
    const prompt = buildScorePrompt(ctx, items);
    expect(prompt.system).toContain("SHORT-ANSWER RULE");
    expect(prompt.system).toContain(String(SHORT_ANSWER_WORDS));
    expect(prompt.user).toContain(items[0]!.answer);
    expect(prompt.user).toContain("Too short");
    expect(prompt.user).toContain("SHORT OR EMPTY");
    expect(prompt.user).toContain("Analyst at a Dubai bank");
  });
});

describe("JSON parsing and validation", () => {
  const good = {
    overallScore: 74,
    band: "Strong",
    strengths: ["Quoted the monthly close result", "Named the Dubai team", "Mentioned a checklist"],
    fixes: ["Add the cycle-time baseline", "Name your personal action more clearly", "Tie the result to the analyst role"],
    practicePlan: "Rewrite the close story with situation, task, action and the two-day result.",
    questions: items.map((item) => ({
      question: item.question,
      answer: "rewritten by model",
      wordCount: 99,
      shortAnswer: false,
      scores: { relevance: 8, structure: 7, specificity: 7, communication: 8, roleFit: 7 },
      strong: "You named the monthly close.",
      missing: "The baseline cycle time is missing.",
      modelAnswer: "I led the monthly close and cut two days with a reviewer checklist.",
    })),
  };

  it("accepts a good scorecard and restores the exact answers", () => {
    const grounded = parseAndGroundScorecard(JSON.stringify(good), items, "en");
    expect(grounded).not.toBeNull();
    expect(grounded!.questions[0]!.answer).toBe(items[0]!.answer);
    expect(grounded!.questions[1]!.answer).toBe("Too short");
    expect(grounded!.questions[1]!.shortAnswer).toBe(true);
    expect(grounded!.questions[1]!.scores.relevance).toBeLessThanOrEqual(3);
  });

  it("rejects malformed JSON", () => {
    expect(parseAndGroundScorecard("{not json", items, "en")).toBeNull();
    expect(parseQuestions("not-json")).toBeNull();
    expect(parseFollowUp("[]", 0)).toBeNull();
  });

  it("grounds a payload with missing fields instead of inventing answers", () => {
    const grounded = groundScorecard({ overallScore: 90, questions: [] }, items, "en");
    expect(grounded).not.toBeNull();
    expect(grounded!.questions[0]!.answer).toBe(items[0]!.answer);
    expect(grounded!.questions[1]!.shortAnswer).toBe(true);
  });

  it("scores empty answers low and never invents content", () => {
    const emptyItems: InterviewItem[] = [{ kind: "main", question: "Introduce yourself.", answer: "" }];
    const fallback = fallbackScorecard(emptyItems, "en");
    expect(fallback.questions[0]!.answer).toBe("");
    expect(fallback.questions[0]!.shortAnswer).toBe(true);
    expect(fallback.questions[0]!.scores.communication).toBe(1);
    expect(fallback.overallScore).toBeLessThanOrEqual(28);
    expect(fallback.band).toBe("Needs work");
    expect(fallback.questions[0]!.modelAnswer.toLowerCase()).toContain("no candidate content");
    const usable = fallbackScorecard([{ kind: "main", question: "Introduce yourself.", answer: "I led a monthly close for a Dubai finance team and cut the cycle by two days using a reviewer checklist." }], "en");
    expect(usable.questions[0]!.shortAnswer).toBe(false);
    expect(usable.questions[0]!.strong.toLowerCase()).not.toContain("very short");
    expect(usable.questions[0]!.scores.relevance).toBeGreaterThan(3);
    expect(isShortAnswer("")).toBe(true);
    expect(wordCount("one two three")).toBe(3);
    expect(bandFor(90)).toBe("Excellent");
  });
});

describe("follow-up generation input", () => {
  it("includes the exact answer, word count, and remaining follow-up cap", () => {
    const prompt = buildFollowUpPrompt({
      ctx,
      question: items[0]!.question,
      answer: items[0]!.answer,
      followUpsUsed: 1,
    });
    expect(prompt.user).toContain(items[0]!.answer);
    expect(prompt.user).toContain("Word count:");
    expect(prompt.system).toContain(`1 of ${FOLLOW_UP_CAP}`);
    expect(parseFollowUp(JSON.stringify({ askFollowUp: true, followUp: "What was the baseline cycle time?" }), 0)?.followUp).toContain("baseline");
    expect(parseFollowUp(JSON.stringify({ askFollowUp: true, followUp: "Another probe?" }), FOLLOW_UP_CAP)).toEqual({ askFollowUp: false, followUp: null });
  });
});

describe("avatar reduced-motion and state logic", () => {
  it("moves through speaking, listening, and thinking, and disables motion when requested", () => {
    expect(nextAvatarState("idle", { type: "speak-start" })).toBe("speaking");
    expect(nextAvatarState("speaking", { type: "speak-end" })).toBe("listening");
    expect(nextAvatarState("listening", { type: "think-start" })).toBe("thinking");
    expect(nextAvatarState("thinking", { type: "think-end" })).toBe("idle");
    expect(prefersReducedMotion({ matches: true })).toBe(true);
    expect(avatarMotionEnabled(true)).toBe(false);
    expect(waveformLevel(true, 0.9, true)).toBe(0.45);
    expect(mouthOpenFromBoundary(0, "Answer")).toBeGreaterThan(0.5);
  });

  it("selects recognition language and merges dictated text into the editable answer", () => {
    expect(recognitionLang("ar")).toBe("ar-AE");
    expect(recognitionLang("en", "en-GB")).toBe("en-GB");
    expect(recognitionLang("en", "en-US")).toBe("en-US");
    expect(mergeTranscript("I led the close", "for a Dubai team", "and cut two days")).toBe("I led the close for a Dubai team and cut two days");
  });
});
