import { describe, expect, it } from "vitest";
import {
  FOLLOW_UP_CAP,
  SHORT_ANSWER_WORDS,
  bandFor,
  buildFollowUpPrompt,
  buildScorePrompt,
  fallbackScorecard,
  groundScorecard,
  groundedStrengths,
  heuristicScores,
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
    expect(fallback.strengths[0]).toMatch(/No clear strengths yet/);
    expect(fallback.strengths.join(" ")).not.toMatch(/quoted exactly|reviewed on its own|only the text you submitted/i);
    const arabicEmpty = fallbackScorecard(emptyItems, "ar");
    expect(arabicEmpty.strengths[0]).toContain("لا توجد نقاط قوة واضحة بعد");
    expect(usable.strengths.every((line) => /monthly close|Dubai finance team|reviewer checklist/i.test(line))).toBe(true);
    expect(isShortAnswer("")).toBe(true);
    expect(wordCount("one two three")).toBe(3);
    expect(bandFor(90)).toBe("Excellent");
  });
});

describe("fallback heuristic scoring", () => {
  it("varies scores with word count, numbers, results, action verbs, and STAR markers", () => {
    const thin = heuristicScores("I led a monthly close for a Dubai finance team and cut the cycle by two days using a reviewer checklist.");
    const rich = heuristicScores("When the monthly close slipped, my task was to rebuild the checklist. I led the analysts, moved reconciliations earlier, and cut the cycle from 7 days to 5 days.");
    const bare = heuristicScores("I worked on finance tasks with the team in the office.");
    expect(new Set(Object.values(thin)).size).toBeGreaterThan(1);
    expect(rich.specificity).toBeGreaterThan(thin.specificity);
    expect(rich.structure).toBeGreaterThan(bare.structure);
    expect(thin.relevance).toBeGreaterThan(bare.relevance);
    expect(bare.specificity).toBeLessThan(thin.specificity);
    const fallback = fallbackScorecard([{
      kind: "main",
      question: "Tell me about a result you owned.",
      answer: "When the monthly close slipped, my task was to rebuild the checklist. I led the analysts, moved reconciliations earlier, and cut the cycle from 7 days to 5 days.",
    }], "en");
    expect(new Set(Object.values(fallback.questions[0]!.scores)).size).toBeGreaterThan(1);
    expect(fallback.strengths[0]).toContain("monthly close");
  });
});

describe("recorded AI scorecard JSON", () => {
  it("parses a realistic model payload and keeps the candidate answers for rendering", () => {
    const recordedItems: InterviewItem[] = [
      {
        kind: "main",
        question: "Introduce yourself and explain why you are applying for the Relationship Manager role.",
        answer: "I led a monthly close for a Dubai finance team and cut the cycle by two days using a reviewer checklist.",
      },
      {
        kind: "followup",
        question: "What changed in the checklist?",
        answer: "I added a reviewer step before the pack went to the finance manager and checked every reconciling item.",
      },
    ];
    const recorded = {
      overallScore: 71,
      band: "Strong",
      strengths: [
        "You said: “I led a monthly close for a Dubai finance team and cut the cycle by two days using a reviewer checklist.”",
        "You said: “I added a reviewer step before the pack went to the finance manager.”",
        "From your answer: “I led a monthly close for a Dubai finance team and cut the cycle by two days using a reviewer checklist.”",
      ],
      fixes: [
        "Name the baseline cycle time before the two-day cut.",
        "Say what you personally changed in the reviewer step.",
        "Tie the close result to the Relationship Manager role.",
      ],
      practicePlan: "Retell the close story with the starting cycle time, your reviewer step, and the two-day result.",
      questions: recordedItems.map((item) => ({
        question: item.question,
        answer: "model rewrite that must be discarded",
        wordCount: 4,
        shortAnswer: false,
        scores: { relevance: 7, structure: 6, specificity: 7, communication: 7, roleFit: 6 },
        strong: "You named the monthly close and the two-day cut.",
        missing: "The starting cycle time is missing.",
        modelAnswer: item.answer,
      })),
    };
    const grounded = parseAndGroundScorecard(JSON.stringify(recorded), recordedItems, "en");
    expect(grounded).not.toBeNull();
    expect(grounded!.overallScore).toBe(71);
    expect(grounded!.band).toBe("Strong");
    expect(grounded!.questions[0]!.answer).toBe(recordedItems[0]!.answer);
    expect(grounded!.questions[1]!.answer).toBe(recordedItems[1]!.answer);
    expect(grounded!.questions[0]!.scores.relevance).toBe(7);
    expect(grounded!.strengths[0]).toContain("monthly close");
    expect(groundedStrengths(recordedItems, "en", ["Clear structure", "Good communication", "Strong presence"])[0]).toContain("monthly close");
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
