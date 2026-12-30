import { z } from "zod";
import { extractJsonText } from "./grok.js";

export const MAIN_QUESTION_COUNT = 8;
export const FOLLOW_UP_CAP = 2;
export const SHORT_ANSWER_WORDS = 15;
export const QUESTION_SECONDS = 120;
export const TIMER_HARD_CUT = false;

export const InterviewLevel = z.enum(["Fresher", "Mid-Career", "Senior", "Executive"]);
export type InterviewLevel = z.infer<typeof InterviewLevel>;

export const InterviewItemSchema = z.object({
  kind: z.enum(["main", "followup"]).default("main"),
  question: z.string().trim().min(1).max(600),
  answer: z.string().max(4000).default(""),
});
export type InterviewItem = z.infer<typeof InterviewItemSchema>;

const score10 = z.coerce.number().int().min(1).max(10);

export const QuestionScoreSchema = z.object({
  question: z.string().trim().min(1).max(600),
  answer: z.string().max(4000),
  wordCount: z.coerce.number().int().min(0),
  shortAnswer: z.boolean(),
  scores: z.object({
    relevance: score10,
    structure: score10,
    specificity: score10,
    communication: score10,
    roleFit: score10,
  }),
  strong: z.string().trim().min(1).max(800),
  missing: z.string().trim().min(1).max(800),
  modelAnswer: z.string().trim().min(1).max(2000),
});

export const ScorecardSchema = z.object({
  overallScore: z.coerce.number().int().min(0).max(100),
  band: z.enum(["Excellent", "Strong", "Developing", "Needs work"]),
  strengths: z.array(z.string().trim().min(1).max(400)).length(3),
  fixes: z.array(z.string().trim().min(1).max(400)).length(3),
  practicePlan: z.string().trim().min(1).max(1200),
  questions: z.array(QuestionScoreSchema).min(1).max(16),
});
export type Scorecard = z.infer<typeof ScorecardSchema>;

export const QuestionsSchema = z.object({
  greeting: z.string().trim().min(1).max(400),
  questions: z.array(z.string().trim().min(8).max(400)).length(MAIN_QUESTION_COUNT),
});
export type QuestionSet = z.infer<typeof QuestionsSchema>;

export const FollowUpSchema = z.object({
  askFollowUp: z.boolean(),
  followUp: z.string().trim().max(400).nullable(),
});
export type FollowUpResult = z.infer<typeof FollowUpSchema>;

export type InterviewContext = {
  industry: string;
  role: string;
  level: InterviewLevel;
  language: "en" | "ar";
  cvSummary: string;
};

export function wordCount(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

export function isShortAnswer(text: string): boolean {
  return wordCount(text) < SHORT_ANSWER_WORDS;
}

export function bandFor(score: number): Scorecard["band"] {
  if (score >= 85) return "Excellent";
  if (score >= 70) return "Strong";
  if (score >= 50) return "Developing";
  return "Needs work";
}

export function contextBlock(ctx: InterviewContext): string {
  const lines = [
    `Interview language: ${ctx.language === "ar" ? "Arabic" : "English"}`,
    `Industry: ${ctx.industry}`,
    `Target role: ${ctx.role || "not stated"}`,
    `Seniority: ${ctx.level}`,
  ];
  if (ctx.cvSummary.trim()) {
    lines.push("Candidate CV excerpts (use only to tailor questions; never invent extra facts):");
    lines.push(ctx.cvSummary.trim().slice(0, 3500));
  } else {
    lines.push("No CV was provided. Tailor questions to the stated role and seniority only.");
  }
  return lines.join("\n");
}

export function buildQuestionPrompt(ctx: InterviewContext): { system: string; user: string } {
  const system = [
    "You are David Mercer, an AI interviewer presenting as a Senior Hiring Director for UAE and Gulf roles.",
    "Write a realistic interview plan. If asked, the interviewer is an AI interviewer. Do not name software vendors.",
    `Return JSON only: {"greeting":"spoken welcome under 40 words","questions":[${MAIN_QUESTION_COUNT} distinct spoken questions]}`,
    "Questions must fit the role, seniority, and CV when a CV is present. Mix introduction, STAR competency, role skill, stakeholder, UAE/Gulf workplace, and a closing motivation question.",
    "Each question is one or two spoken sentences, no markdown, no numbering.",
    ctx.language === "ar" ? "Write the greeting and every question in Arabic." : "Write the greeting and every question in English.",
  ].join("\n");
  return { system, user: contextBlock(ctx) + "\n\nCreate the greeting and exactly 8 main questions." };
}

export function fallbackQuestions(ctx: InterviewContext): QuestionSet {
  const role = ctx.role || (ctx.language === "ar" ? "هذا الدور" : "this role");
  if (ctx.language === "ar") {
    return {
      greeting: `مرحبًا، أنا ديفيد ميرسر، محاور يعمل بالذكاء الاصطناعي. سنمر على ثمانية أسئلة لدور ${role}.`,
      questions: [
        `عرّف بنفسك ولماذا تتقدم لدور ${role}.`,
        "صف موقفًا تحملت فيه مسؤولية واضحة وما النتيجة التي حققتها.",
        `ما المهارة الأهم التي تستخدمها في عمل يومي مرتبط بدور ${role}؟ أعط مثالًا.`,
        "حدّثني عن مرة تعاملت فيها مع صاحب مصلحة صعب أو فريق متعدد الثقافات.",
        "كيف ترتب أولوياتك عندما تتغير المواعيد النهائية؟",
        "ما الذي تعرفه عن أسلوب العمل في الإمارات أو الخليج ويتصل بهذا الدور؟",
        "صف خطأ أو انتكاسة تعلمت منها، وما الذي غيّرته بعد ذلك.",
        `لماذا يجب أن نختارك لهذا الدور في ${ctx.industry}؟`,
      ],
    };
  }
  return {
    greeting: `Hello, I am David Mercer, an AI interviewer. We will cover eight questions for the ${role} role.`,
    questions: [
      `Introduce yourself and explain why you are applying for the ${role} role.`,
      "Tell me about a result you personally owned. What was the situation, your action, and the outcome?",
      `Which skill matters most in day-to-day work for a ${role}, and how have you used it?`,
      "Describe a time you worked with a difficult stakeholder or a multicultural team.",
      "How do you prioritise when deadlines move?",
      "What do you understand about working in the UAE or wider Gulf that matters for this role?",
      "Tell me about a setback you learned from, and what you changed afterwards.",
      `Why should we hire you for this ${ctx.industry} role?`,
    ],
  };
}

export function buildFollowUpPrompt(input: {
  ctx: InterviewContext;
  question: string;
  answer: string;
  followUpsUsed: number;
}): { system: string; user: string } {
  const system = [
    "You are David Mercer, an AI interviewer. Decide whether one adaptive follow-up is warranted.",
    "The follow-up MUST quote or paraphrase a specific detail from the candidate's actual answer.",
    "If the answer is empty, skipped, or under 15 words, you may ask one short probe for a concrete example, without inventing facts.",
    `Follow-ups already used in this interview: ${input.followUpsUsed} of ${FOLLOW_UP_CAP}. If the cap is reached, askFollowUp must be false.`,
    'Return JSON only: {"askFollowUp": boolean, "followUp": string | null}',
    input.ctx.language === "ar" ? "If you ask a follow-up, write it in Arabic." : "If you ask a follow-up, write it in English.",
    "Do not name software vendors.",
  ].join("\n");
  const user = [
    contextBlock(input.ctx),
    "",
    "Main question:",
    input.question,
    "",
    "Candidate answer (exact):",
    input.answer.trim() ? input.answer : "[no answer]",
    "",
    `Word count: ${wordCount(input.answer)}`,
  ].join("\n");
  return { system, user };
}

export function fallbackFollowUp(answer: string, followUpsUsed: number, language: "en" | "ar"): FollowUpResult {
  if (followUpsUsed >= FOLLOW_UP_CAP) return { askFollowUp: false, followUp: null };
  if (!isShortAnswer(answer) && wordCount(answer) >= 40) return { askFollowUp: false, followUp: null };
  const followUp = language === "ar"
    ? "هل يمكنك إعطاء مثال محدد مما قلته، مع دورك الشخصي والنتيجة؟"
    : "Can you give one specific example from what you just said, including your own role and the result?";
  return { askFollowUp: true, followUp };
}

export function buildScorePrompt(ctx: InterviewContext, items: InterviewItem[]): { system: string; user: string } {
  const system = [
    "You are an expert UAE and Gulf hiring panel scoring a mock interview. Be honest and specific.",
    "Score ONLY what the candidate actually entered. Quote their exact answers. Never invent employers, metrics, or stories they did not write.",
    `SHORT-ANSWER RULE: if an answer is empty or under ${SHORT_ANSWER_WORDS} words, you MUST set shortAnswer true, score every dimension 1-3, say the answer was too short or missing, and the modelAnswer must not invent content they did not provide.`,
    "Per question scores are integers 1-10 for relevance, structure (STAR), specificity, communication, and roleFit.",
    "strong, missing, and modelAnswer must be grounded in that answer. If the answer is usable, rebuild the model answer from THEIR content.",
    "Overall: overallScore 0-100, band Excellent | Strong | Developing | Needs work, exactly 3 strengths, exactly 3 fixes, and a short practicePlan.",
    "Do not name software vendors.",
    'Return JSON only with keys: overallScore, band, strengths, fixes, practicePlan, questions[{question, answer, wordCount, shortAnswer, scores{relevance, structure, specificity, communication, roleFit}, strong, missing, modelAnswer}]',
    ctx.language === "ar" ? "Write narrative feedback in Arabic. Keep band in English enum values." : "Write narrative feedback in English.",
  ].join("\n");
  const transcript = items.map((item, index) => {
    const words = wordCount(item.answer);
    return [
      `Item ${index + 1} (${item.kind})`,
      `Question: ${item.question}`,
      `Exact candidate answer: ${item.answer.trim() ? item.answer : "[empty]"}`,
      `Word count: ${words}${words < SHORT_ANSWER_WORDS ? " — SHORT OR EMPTY, score low and call this out" : ""}`,
    ].join("\n");
  }).join("\n\n");
  return { system, user: contextBlock(ctx) + "\n\nScore every item below.\n\n" + transcript };
}

export function parseJsonObject(raw: string): unknown {
  const text = extractJsonText(raw);
  return JSON.parse(text) as unknown;
}

function clampScore(value: unknown, max = 10): number {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 1;
  return Math.max(1, Math.min(max, n));
}

const ACTION_VERBS = /\b(led|owned|built|created|managed|implemented|introduced|moved|added|cut|reduced|improved|delivered|closed|ran|designed|negotiated|trained|resolved)\b|قدت|أدرت|نفذت|حسّنت|خفضت|أنجزت/i;
const RESULT_MARKERS = /\b(result|outcome|because|therefore|so that|percent|days?|hours?|weeks?)\b|نتيجة|لذلك|٪|%/i;
const STAR_MARKERS = /\b(situation|task|action|result|when|after|before|then)\b|الموقف|المهمة|الإجراء|النتيجة|عندما|بعد/i;
const NUMBER_MARKERS = /\d|[٠-٩]|(\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b)|واحد|اثنان|ثلاثة|أربعة|خمسة/i;

export function heuristicScores(answer: string): Scorecard["questions"][number]["scores"] {
  const words = wordCount(answer);
  if (words === 0) return { relevance: 1, structure: 1, specificity: 1, communication: 1, roleFit: 1 };
  if (words < SHORT_ANSWER_WORDS) return { relevance: 3, structure: 2, specificity: 2, communication: 3, roleFit: 2 };
  const hasNumber = NUMBER_MARKERS.test(answer);
  const hasResult = RESULT_MARKERS.test(answer) || hasNumber;
  const hasAction = ACTION_VERBS.test(answer);
  const hasStar = STAR_MARKERS.test(answer);
  const base = words >= 60 ? 7 : words >= 40 ? 6 : words >= 25 ? 5 : 4;
  return {
    relevance: clampScore(base + (hasAction ? 1 : 0) + (hasResult ? 1 : 0)),
    structure: clampScore(base - 1 + (hasStar ? 2 : 0) + (hasAction && hasResult ? 1 : 0)),
    specificity: clampScore(base - 1 + (hasNumber ? 2 : 0) + (hasResult ? 1 : 0)),
    communication: clampScore(base + (words >= 25 ? 1 : 0) + (words >= 40 ? 1 : 0)),
    roleFit: clampScore(base + (hasAction ? 1 : 0)),
  };
}

function quoteSnippet(answer: string): string {
  const clean = answer.trim().replace(/\s+/g, " ");
  return clean.length > 140 ? `${clean.slice(0, 137)}…` : clean;
}

export function groundedStrengths(items: InterviewItem[], language: "en" | "ar", aiStrengths?: string[]): [string, string, string] {
  const evidence = items.filter((item) => !isShortAnswer(item.answer));
  if (evidence.length === 0) {
    return language === "ar"
      ? [
        "لا توجد نقاط قوة واضحة بعد — معظم الإجابات كانت فارغة أو أقل من ١٥ كلمة.",
        "لم تتضمن أي إجابة نتيجة محددة يمكن اعتبارها نقطة قوة.",
        "ستظهر نقاط القوة هنا بعد إدخال إجابة كاملة من خبرتك الفعلية.",
      ]
      : [
        "No clear strengths yet — most answers were empty or under 15 words.",
        "No answer included a concrete result that could be scored as a strength.",
        "Strengths will appear here once a full answer from your real experience is entered.",
      ];
  }
  const cited: string[] = [];
  for (const item of evidence) {
    if (cited.length >= 3) break;
    cited.push(language === "ar" ? `ذكرت: «${quoteSnippet(item.answer)}».` : `You said: “${quoteSnippet(item.answer)}”.`);
  }
  const clauses = evidence.flatMap((item) => item.answer.split(/[.!?؟]/).map((part) => part.trim()).filter((part) => wordCount(part) >= 4));
  for (const clause of clauses) {
    if (cited.length >= 3) break;
    const line = language === "ar" ? `من إجابتك: «${quoteSnippet(clause)}».` : `From your answer: “${quoteSnippet(clause)}”.`;
    if (!cited.includes(line)) cited.push(line);
  }
  while (cited.length < 3) {
    const source = evidence[0]!;
    cited.push(language === "ar"
      ? `إجابتك تضمّنت: «${quoteSnippet(source.answer)}».`
      : `Your answer included: “${quoteSnippet(source.answer)}”.`);
  }
  if (aiStrengths?.length === 3) {
    const grounded = aiStrengths.map((line, index) => {
      const citesCandidate = evidence.some((item) => {
        const snippet = quoteSnippet(item.answer).slice(0, 24).toLowerCase();
        return snippet.length >= 8 && line.toLowerCase().includes(snippet.slice(0, 12));
      });
      return citesCandidate ? line : cited[index]!;
    });
    return [grounded[0]!, grounded[1]!, grounded[2]!];
  }
  return [cited[0]!, cited[1]!, cited[2]!];
}

function groundedQuestion(item: InterviewItem, raw: Partial<Scorecard["questions"][number]> | undefined, language: "en" | "ar"): Scorecard["questions"][number] {
  const words = wordCount(item.answer);
  const short = words < SHORT_ANSWER_WORDS;
  const empty = words === 0;
  const scores = {
    relevance: clampScore(raw?.scores?.relevance),
    structure: clampScore(raw?.scores?.structure),
    specificity: clampScore(raw?.scores?.specificity),
    communication: clampScore(raw?.scores?.communication),
    roleFit: clampScore(raw?.scores?.roleFit),
  };
  const quoted = item.answer;
  if (short) {
    for (const key of Object.keys(scores) as (keyof typeof scores)[]) scores[key] = Math.min(Number.isFinite(Number(raw?.scores?.[key])) ? scores[key] : (empty ? 1 : 3), empty ? 1 : 3);
  } else if (!raw?.scores) {
    Object.assign(scores, heuristicScores(item.answer));
  }
  const shortStrong = language === "ar"
    ? (empty ? "لم تُقدَّم إجابة لهذا السؤال." : `الإجابة قصيرة جدًا (${words} كلمات): «${quoted}».`)
    : (empty ? "No answer was entered for this question." : `The answer is very short (${words} words): “${quoted}”.`);
  const shortMissing = language === "ar"
    ? "الإجابة فارغة أو أقل من ١٥ كلمة، لذلك لا يمكن تقييم الأدلة أو هيكل STAR."
    : "The answer is empty or under 15 words, so STAR structure and evidence cannot be assessed.";
  const shortModel = language === "ar"
    ? (empty
      ? "لا يوجد محتوى من المرشح لإعادة بنائه. أدخل إجابة كاملة تتضمن الموقف والمهمة والإجراء والنتيجة."
      : `أعد بناء الإجابة فقط مما كُتب: «${quoted}». أضف موقفًا ومهمة وإجراءً ونتيجة دون اختراع حقائق جديدة.`)
    : (empty
      ? "There is no candidate content to rebuild. Enter a full answer with situation, task, action, and result."
      : `Rebuild only from what was entered: “${quoted}”. Add situation, task, action, and result without inventing new facts.`);
  const groundedStrong = language === "ar"
    ? `استند التقييم إلى النص الذي أدخلته فقط: «${quoted}».`
    : `Scoring used only the text you entered: “${quoted}”.`;
  const groundedMissing = language === "ar"
    ? "أضف موقفًا ومهمة وإجراءً ونتيجة أوضح من خبرتك الفعلية، من دون إضافة وقائع جديدة."
    : "Add a clearer situation, task, action, and result from your real experience, without adding new facts.";
  const groundedModel = language === "ar"
    ? `أعد بناء الإجابة فقط مما كُتب: «${quoted}».`
    : `Rebuild only from what was entered: “${quoted}”.`;
  return {
    question: item.question,
    answer: quoted,
    wordCount: words,
    shortAnswer: short,
    scores,
    strong: short ? shortStrong : (raw?.strong?.trim() || groundedStrong),
    missing: short ? shortMissing : (raw?.missing?.trim() || groundedMissing),
    modelAnswer: short ? shortModel : (raw?.modelAnswer?.trim() || groundedModel),
  };
}

export function groundScorecard(raw: unknown, items: InterviewItem[], language: "en" | "ar"): Scorecard | null {
  const parsed = ScorecardSchema.safeParse(raw);
  const questions = items.map((item, index) => {
    const fromAi = parsed.success ? parsed.data.questions[index] : (raw && typeof raw === "object" && Array.isArray((raw as { questions?: unknown }).questions)
      ? ((raw as { questions: Partial<Scorecard["questions"][number]>[] }).questions[index])
      : undefined);
    return groundedQuestion(item, fromAi, language);
  });
  const averages = questions.map((row) => (row.scores.relevance + row.scores.structure + row.scores.specificity + row.scores.communication + row.scores.roleFit) / 5);
  const overallFromItems = Math.round((averages.reduce((sum, value) => sum + value, 0) / Math.max(1, averages.length)) * 10);
  const shortCount = questions.filter((row) => row.shortAnswer).length;
  let overallScore = parsed.success ? parsed.data.overallScore : overallFromItems;
  if (shortCount === questions.length) overallScore = Math.min(overallScore, 28);
  else if (shortCount > 0) overallScore = Math.min(overallScore, Math.max(overallFromItems, 45));
  overallScore = Math.max(0, Math.min(100, Math.round(overallScore)));
  if (shortCount === questions.length) overallScore = Math.min(overallScore, 28);

  const fallback = fallbackScorecard(items, language);
  const strengths = parsed.success ? parsed.data.strengths : fallback.strengths;
  const fixes = parsed.success ? parsed.data.fixes : fallback.fixes;
  const practicePlan = parsed.success ? parsed.data.practicePlan : fallback.practicePlan;
  return {
    overallScore,
    band: bandFor(overallScore),
    strengths: groundedStrengths(items, language, parsed.success ? strengths : undefined),
    fixes: shortCount > 0 && !fixes.some((line) => /15|١٥|short|قصير|empty|فارغ/i.test(line))
      ? [fallback.fixes[0]!, fixes[0]!, fixes[1]!].slice(0, 3) as [string, string, string]
      : fixes,
    practicePlan: shortCount === questions.length ? fallback.practicePlan : practicePlan,
    questions,
  };
}

export function fallbackScorecard(items: InterviewItem[], language: "en" | "ar"): Scorecard {
  const questions = items.map((item) => groundedQuestion(item, undefined, language));
  const averages = questions.map((row) => (row.scores.relevance + row.scores.structure + row.scores.specificity + row.scores.communication + row.scores.roleFit) / 5);
  let overallScore = Math.round((averages.reduce((sum, value) => sum + value, 0) / Math.max(1, averages.length)) * 10);
  if (questions.every((row) => row.shortAnswer)) overallScore = Math.min(overallScore, 20);
  const short = questions.filter((row) => row.shortAnswer).length;
  if (language === "ar") {
    return {
      overallScore,
      band: bandFor(overallScore),
      strengths: groundedStrengths(items, "ar"),
      fixes: [
        short ? `${short} إجابة كانت فارغة أو أقصر من ١٥ كلمة.` : "أضف أرقامًا ونتيجة واضحة في كل إجابة.",
        "استخدم هيكل STAR: الموقف، المهمة، الإجراء، النتيجة.",
        "اربط كل إجابة بمتطلبات الدور المستهدف.",
      ],
      practicePlan: "أعد الإجابة عن الأسئلة القصيرة بجمل كاملة من خبرتك الفعلية، ثم أعد المقابلة التجريبية.",
      questions,
    };
  }
  return {
    overallScore,
    band: bandFor(overallScore),
    strengths: groundedStrengths(items, "en"),
    fixes: [
      short ? `${short} answer${short === 1 ? " was" : "s were"} empty or under 15 words.` : "Add a measurable result to each answer.",
      "Use STAR: situation, task, action, result.",
      "Tie each answer to the target role.",
    ],
    practicePlan: "Rewrite any short answers in full sentences from your real experience, then run another mock interview.",
    questions,
  };
}

export function parseAndGroundScorecard(raw: string, items: InterviewItem[], language: "en" | "ar"): Scorecard | null {
  try {
    const parsed = parseJsonObject(raw);
    return groundScorecard(parsed, items, language);
  } catch {
    return null;
  }
}

export function parseQuestions(raw: string): QuestionSet | null {
  try {
    const parsed = QuestionsSchema.safeParse(parseJsonObject(raw));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

export function parseFollowUp(raw: string, followUpsUsed: number): FollowUpResult | null {
  try {
    const parsed = FollowUpSchema.safeParse(parseJsonObject(raw));
    if (!parsed.success) return null;
    if (followUpsUsed >= FOLLOW_UP_CAP) return { askFollowUp: false, followUp: null };
    if (!parsed.data.askFollowUp || !parsed.data.followUp?.trim()) return { askFollowUp: false, followUp: null };
    return { askFollowUp: true, followUp: parsed.data.followUp.trim() };
  } catch {
    return null;
  }
}
