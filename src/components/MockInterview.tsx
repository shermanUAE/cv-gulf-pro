import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, Check, Crown, Download, Lock, Mic, MicOff, RotateCcw, Send, SkipForward, Sparkles, Timer, Trophy, Volume2 } from "lucide-react";
import { toast } from "sonner";
import { InterviewAvatar } from "./InterviewAvatar";
import { MembershipModal } from "./MembershipModal";
import { SiteFooter, SiteHeader } from "./SiteHeader";
import { loadDraftState } from "../lib/drafts";
import { deliverFile } from "../lib/export/download";
import { generateInterviewPdf } from "../lib/export/interview-pdf";
import { useLocale } from "../lib/i18n";
import { nextAvatarState, prefersReducedMotion, type InterviewerState } from "../lib/interview-avatar";
import { mergeTranscript, pickVoice, recognitionCtor, recognitionLang, speechSynthesisAvailable, type Recognition } from "../lib/interview-speech";
import { listSavedCvs } from "../lib/library";
import { uaeSectors } from "../lib/options";
import { interviewCopy } from "../lib/page-copy";
import { useAuth } from "../lib/session";
import { turnstileHeaders } from "../lib/turnstile";
import type { CV } from "../lib/builder-model";

const QUESTION_SECONDS = 120;
const MAIN_QUESTIONS = 8;
const levels = ["Fresher", "Mid-Career", "Senior", "Executive"] as const;
type Level = (typeof levels)[number];

type Scorecard = {
  overallScore: number;
  band: string;
  strengths: string[];
  fixes: string[];
  practicePlan: string;
  questions: {
    question: string;
    answer: string;
    wordCount: number;
    shortAnswer: boolean;
    scores: { relevance: number; structure: number; specificity: number; communication: number; roleFit: number };
    strong: string;
    missing: string;
    modelAnswer: string;
  }[];
};

type Item = { kind: "main" | "followup"; question: string; answer: string };

function clock(seconds: number) {
  const s = Math.max(0, Math.ceil(seconds));
  return String(Math.floor(s / 60)).padStart(2, "0") + ":" + String(s % 60).padStart(2, "0");
}

function cvSummaryFrom(cv: CV | null): string {
  if (!cv) return "";
  const experience = cv.experience.map((row) => `${row.title} · ${row.company} · ${row.period}\n${row.bullets}`).join("\n\n");
  return [cv.fullName, cv.headline, cv.targetRole, cv.summary, cv.skills, experience].filter(Boolean).join("\n\n").slice(0, 3500);
}

async function callApi<T>(body: Record<string, unknown>): Promise<T> {
  const response = await fetch("/api/mock-interview", {
    method: "POST",
    credentials: "include",
    headers: { "content-type": "application/json", ...turnstileHeaders() },
    body: JSON.stringify(body),
  });
  const payload = (await response.json().catch(() => ({}))) as T & { error?: string };
  if (!response.ok) throw new Error(payload.error || "The interviewer could not respond. Please try again.");
  return payload;
}

export function MockInterview() {
  const auth = useAuth();
  if (!auth.ready) return <div className="min-h-screen bg-navy-950" />;
  if (!auth.user?.unlocked) return <LockedPreview />;
  return <Studio />;
}

function LockedPreview() {
  const auth = useAuth();
  const copy = interviewCopy(useLocale().locale);
  const reducedMotion = useMemo(() => prefersReducedMotion(typeof window === "undefined" ? null : window.matchMedia("(prefers-reduced-motion: reduce)")), []);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirmAccess(input: { mode: "signup" | "login" | "unlock"; name: string; email: string; password: string }) {
    setBusy(true);
    setError(null);
    try {
      if (input.mode === "signup") await auth.signup({ name: input.name, email: input.email, password: input.password });
      if (input.mode === "login") await auth.login({ email: input.email, password: input.password });
      await auth.unlock();
      setOpen(false);
      toast.success(copy.unlockedToast);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : copy.retry);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      <section className="relative isolate overflow-hidden bg-navy-950 text-sand-50">
        <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top_right,rgba(197,164,126,0.25),transparent_55%)]" />
        <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-6 py-14 lg:grid-cols-[1fr_1.15fr] lg:py-20">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full bg-gold-600 px-3.5 py-1.5 text-[11px] font-bold tracking-widest text-navy-950 uppercase"><Crown className="size-3.5" /> {copy.paidOnly}</span>
            <h1 className="font-display mt-5 text-4xl font-medium sm:text-6xl">{copy.lockedTitle}</h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-sand-50/75 sm:text-lg">{copy.lockedBody}</p>
            <ul className="mt-7 grid gap-3 p-0 text-sm sm:grid-cols-2">
              {copy.lockedPoints.map((item) => (
                <li key={item} className="flex list-none items-center gap-2 text-sand-50/85"><Check className="size-4 shrink-0 text-gold-500" /> {item}</li>
              ))}
            </ul>
          </div>
          <InterviewAvatar state="idle" reducedMotion={reducedMotion} speakPulse={0.2} alt={copy.avatarAlt} stateLabel={copy.idle} />
        </div>
      </section>
      <main className="mx-auto grid max-w-6xl gap-8 px-6 py-14">
        <section className="relative overflow-hidden rounded-3xl bg-navy-950 p-8 text-center text-sand-50 shadow-xl ring-1 ring-gold-600/40 sm:p-12">
          <Lock className="mx-auto size-8 text-gold-500" />
          <p className="mt-4 text-[11px] font-semibold tracking-[0.25em] text-gold-500 uppercase">{copy.unlockEyebrow}</p>
          <h2 className="font-display mx-auto mt-3 max-w-2xl text-3xl sm:text-5xl">{copy.unlockTitle}</h2>
          <p className="mx-auto mt-4 max-w-xl text-sm text-sand-50/70">{copy.unlockBody}</p>
          <button type="button" onClick={() => setOpen(true)} className="mt-8 inline-flex items-center gap-2 rounded-xl bg-gold-600 px-7 py-4 text-sm font-semibold text-navy-950 shadow-lg shadow-gold-600/25">
            {copy.unlockCta} <ArrowRight className="size-4" />
          </button>
          {!auth.user && <p className="mt-4 text-xs text-sand-50/60">{copy.freeAccount} <Link to="/signup?next=/mock-interview" className="font-semibold text-gold-500">{copy.signup}</Link> · <Link to="/login?next=/mock-interview" className="font-semibold text-gold-500">{copy.login}</Link>.</p>}
        </section>
      </main>
      <MembershipModal open={open} user={auth.user} busy={busy} error={error} onClose={() => setOpen(false)} onSubmit={(input) => void confirmAccess(input)} />
      <SiteFooter />
    </div>
  );
}

function Studio() {
  const { locale } = useLocale();
  const copy = interviewCopy(locale);
  const auth = useAuth();
  const reducedMotion = useMemo(() => prefersReducedMotion(typeof window === "undefined" ? null : window.matchMedia("(prefers-reduced-motion: reduce)")), []);
  const [phase, setPhase] = useState<"setup" | "live" | "evaluating" | "report">("setup");
  const [sector, setSector] = useState(uaeSectors.find((item) => item.id === "finance")?.id ?? uaeSectors[0]!.id);
  const [custom, setCustom] = useState("");
  const [role, setRole] = useState("");
  const [level, setLevel] = useState<Level>("Mid-Career");
  const [cv, setCv] = useState<CV | null>(null);
  const [cvNote, setCvNote] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [report, setReport] = useState<Scorecard | null>(null);
  const [evalError, setEvalError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [plan, setPlan] = useState<{ greeting: string; questions: string[]; premiumVoice: boolean } | null>(null);

  const industry = sector === "custom" ? custom.trim() : (locale === "ar" ? uaeSectors.find((item) => item.id === sector)?.ar : uaeSectors.find((item) => item.id === sector)?.en) ?? "";
  const titles = uaeSectors.find((item) => item.id === sector)?.titles ?? [];
  const config = { industry, role: role.trim(), level, language: locale, cvSummary: cvSummaryFrom(cv) };

  useEffect(() => {
    let active = true;
    const drafts = loadDraftState();
    const draft = drafts.drafts.find((row) => row.id === drafts.activeId)?.cv ?? drafts.drafts[0]?.cv ?? null;
    const apply = (next: CV | null) => {
      if (!active || !next) return;
      setCv(next);
      const nextRole = next.targetRole || next.headline;
      if (nextRole) setRole((current) => current || nextRole);
      if (next.sector) {
        const match = uaeSectors.find((item) => item.en === next.sector || item.ar === next.sector || item.id === next.sector);
        if (match) setSector(match.id);
      }
      setCvNote(copy.usingCv);
    };
    apply(draft && (draft.headline || draft.targetRole || draft.summary) ? draft : null);
    if (auth.user?.email) {
      void listSavedCvs(auth.user.email).then((rows) => {
        if (rows[0]?.cv) apply(rows[0].cv);
      }).catch(() => undefined);
    }
    return () => { active = false; };
  }, [auth.user?.email, copy.usingCv]);

  async function begin() {
    if (industry.length < 2) {
      toast.error(copy.needIndustry);
      return;
    }
    if (role.trim().length < 2) {
      toast.error(copy.needRole);
      return;
    }
    try {
      if (speechSynthesisAvailable()) {
        const warm = new SpeechSynthesisUtterance(" ");
        warm.volume = 0;
        window.speechSynthesis.speak(warm);
      }
    } catch {
      /* speech optional */
    }
    setPhase("live");
    setReport(null);
    setItems([]);
    try {
      const started = await callApi<{ sessionId: string; greeting: string; questions: string[]; premiumVoice?: boolean }>({ action: "start", ...config });
      setSessionId(started.sessionId);
      setPlan({ greeting: started.greeting, questions: started.questions, premiumVoice: Boolean(started.premiumVoice) });
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : copy.interviewerError);
      setPhase("setup");
    }
  }

  async function evaluate(finalItems: Item[], activeSessionId = sessionId) {
    setPhase("evaluating");
    setEvalError(null);
    setItems(finalItems);
    try {
      const result = await callApi<Scorecard>({ action: "evaluate", ...config, sessionId: activeSessionId, items: finalItems });
      setReport(result);
      setPhase("report");
    } catch (caught) {
      setEvalError(caught instanceof Error ? caught.message : copy.scoreFail);
    }
  }

  return (
    <div className="min-h-screen bg-sand-50 text-navy-900">
      <SiteHeader />
      {phase === "setup" && (
        <section className="relative isolate overflow-hidden bg-navy-950 text-sand-50">
          <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-6 py-12 lg:grid-cols-[1fr_1.1fr] lg:py-16">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full bg-gold-600/20 px-3.5 py-1.5 text-[11px] font-bold tracking-widest text-gold-500 uppercase"><Crown className="size-3.5" /> {copy.memberRoom}</span>
              <h1 className="font-display mt-4 text-4xl font-medium sm:text-5xl">{copy.studioTitle}</h1>
              <p className="mt-3 max-w-xl text-sand-50/70">{copy.studioBody}</p>
              {cvNote && <p className="mt-3 text-sm text-gold-500">{cvNote}</p>}
              <div className="mt-6 grid gap-4 rounded-3xl bg-white/5 p-5 ring-1 ring-white/10 sm:p-6">
                <label className="grid gap-1.5 text-xs font-semibold tracking-wide text-sand-50/60 uppercase">{copy.industry}
                  <select value={sector} onChange={(event) => setSector(event.target.value)} className="rounded-lg border border-white/10 bg-navy-900 px-3 py-2.5 text-sm font-normal tracking-normal text-sand-50 normal-case outline-none focus:ring-2 focus:ring-gold-600">
                    {uaeSectors.map((item) => <option key={item.id} value={item.id}>{locale === "ar" ? item.ar : item.en}</option>)}
                    <option value="custom">{copy.customSector}</option>
                  </select>
                </label>
                {sector === "custom" && (
                  <label className="grid gap-1.5 text-xs font-semibold tracking-wide text-sand-50/60 uppercase">{copy.customLabel}
                    <input value={custom} onChange={(event) => setCustom(event.target.value)} placeholder={copy.customPlaceholder} className="rounded-lg border border-white/10 bg-navy-900 px-3 py-2.5 text-sm font-normal tracking-normal text-sand-50 normal-case outline-none" />
                  </label>
                )}
                <label className="grid gap-1.5 text-xs font-semibold tracking-wide text-sand-50/60 uppercase">{copy.targetRole}
                  <input list="mock-titles" value={role} onChange={(event) => setRole(event.target.value)} placeholder={titles[0] ? titles[0] : copy.rolePlaceholder} className="rounded-lg border border-white/10 bg-navy-900 px-3 py-2.5 text-sm font-normal tracking-normal text-sand-50 normal-case outline-none" />
                  <datalist id="mock-titles">{titles.map((title) => <option key={title} value={title} />)}</datalist>
                </label>
                <div className="grid gap-1.5 text-xs font-semibold tracking-wide text-sand-50/60 uppercase">{copy.level}
                  <div role="radiogroup" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {levels.map((item) => (
                      <button key={item} type="button" role="radio" aria-checked={level === item} onClick={() => setLevel(item)} className={"rounded-lg px-2 py-2.5 text-xs font-semibold tracking-normal normal-case " + (level === item ? "bg-gold-600 text-navy-950" : "bg-navy-900 text-sand-50 ring-1 ring-white/10")}>{copy.levels[item]}</button>
                    ))}
                  </div>
                </div>
                <button type="button" onClick={() => void begin()} className="mt-1 inline-flex items-center justify-center gap-2 rounded-xl bg-gold-600 px-6 py-4 text-sm font-semibold text-navy-950"><Timer className="size-4" /> {copy.start}</button>
                <p className="m-0 text-[11px] leading-relaxed text-sand-50/50">{copy.setupNote}</p>
              </div>
            </div>
            <InterviewAvatar state="idle" reducedMotion={reducedMotion} speakPulse={0.2} alt={copy.avatarAlt} stateLabel={copy.waiting} />
          </div>
        </section>
      )}
      {phase === "live" && plan && sessionId && (
        <LiveInterview
          config={config}
          sessionId={sessionId}
          greeting={plan.greeting}
          questions={plan.questions}
          premiumVoice={plan.premiumVoice}
          onEnd={(finalItems) => void evaluate(finalItems, sessionId)}
        />
      )}
      {phase === "live" && (!plan || !sessionId) && (
        <section className="grid min-h-[70vh] place-items-center bg-navy-950 text-sand-50">
          <p>{copy.connecting}</p>
        </section>
      )}
      {phase === "evaluating" && (
        <section className="grid min-h-[70vh] place-items-center bg-navy-950 px-6 text-center text-sand-50">
          <div>
            {!evalError ? (
              <>
                <div className="mx-auto size-16 animate-spin rounded-full border-4 border-gold-600/20 border-t-gold-500" />
                <h2 className="font-display mt-6 text-3xl">{copy.preparing}</h2>
                <p className="text-sand-50/60">{copy.reviewing}</p>
              </>
            ) : (
              <>
                <h2 className="font-display text-3xl">{copy.scoreErrorTitle}</h2>
                <p className="text-sand-50/70">{evalError}</p>
                <button type="button" className="mt-6 rounded-xl bg-gold-600 px-5 py-3 text-sm font-semibold text-navy-950" onClick={() => void evaluate(items)}>{copy.tryAgain}</button>
              </>
            )}
          </div>
        </section>
      )}
      {phase === "report" && report && <ScorecardView report={report} config={config} paid={Boolean(auth.user?.unlocked)} onRestart={() => { setPlan(null); setSessionId(null); setPhase("setup"); }} />}
      <SiteFooter />
    </div>
  );
}

function LiveInterview({
  config,
  sessionId,
  greeting,
  questions,
  premiumVoice,
  onEnd,
}: {
  config: { industry: string; role: string; level: Level; language: "en" | "ar"; cvSummary: string };
  sessionId: string;
  greeting: string;
  questions: string[];
  premiumVoice: boolean;
  onEnd: (items: Item[]) => void;
}) {
  const copy = interviewCopy(config.language);
  const [state, setState] = useState<InterviewerState>("thinking");
  const [caption, setCaption] = useState(greeting);
  const [answer, setAnswer] = useState("");
  const [interim, setInterim] = useState("");
  const [index, setIndex] = useState(-1);
  const [followUp, setFollowUp] = useState<string | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [remaining, setRemaining] = useState(QUESTION_SECONDS);
  const [listening, setListening] = useState(false);
  const [micNote, setMicNote] = useState<string | null>(null);
  const [speakPulse, setSpeakPulse] = useState(0.2);
  const [busy, setBusy] = useState(false);
  const reducedMotion = useMemo(() => prefersReducedMotion(typeof window === "undefined" ? null : window.matchMedia("(prefers-reduced-motion: reduce)")), []);
  const recRef = useRef<Recognition | null>(null);
  const committedRef = useRef("");
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const areaRef = useRef<HTMLTextAreaElement | null>(null);
  const warned = useRef(false);
  const currentQuestion = followUp ?? (index < 0 ? greeting : questions[index] ?? "");
  const progressLabel = followUp
    ? copy.followUpProgress.replace("{n}", String(Math.max(1, index + 1)))
    : index < 0
      ? copy.introProgress
      : copy.questionProgress.replace("{n}", String(index + 1)).replace("{total}", String(MAIN_QUESTIONS));

  const setAvatar = useCallback((event: Parameters<typeof nextAvatarState>[1]) => {
    setState((current) => nextAvatarState(current, event));
  }, []);

  const stopSpeech = useCallback(() => {
    if (speechSynthesisAvailable()) window.speechSynthesis.cancel();
    audioRef.current?.pause();
    audioRef.current = null;
  }, []);

  const speak = useCallback(async (text: string) => {
    setCaption(text);
    setAvatar({ type: "speak-start" });
    stopSpeech();
    const finish = () => {
      setAvatar({ type: "speak-end" });
      setSpeakPulse(0.2);
    };
    if (premiumVoice) {
      try {
        const response = await fetch("/api/mock-interview", {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json", ...turnstileHeaders() },
          body: JSON.stringify({ action: "tts", ...config, sessionId, text }),
        });
        if (response.ok) {
          const blob = await response.blob();
          const url = URL.createObjectURL(blob);
          const audio = new Audio(url);
          audioRef.current = audio;
          audio.ontimeupdate = () => setSpeakPulse(0.35 + ((audio.currentTime * 8) % 1) * 0.6);
          audio.onended = () => { URL.revokeObjectURL(url); finish(); };
          audio.onerror = finish;
          await audio.play();
          return;
        }
      } catch {
        /* fall back to browser speech */
      }
    }
    if (!speechSynthesisAvailable()) {
      window.setTimeout(finish, Math.min(5000, 800 + text.length * 20));
      return;
    }
    const utterance = new SpeechSynthesisUtterance(text);
    const voice = pickVoice(config.language);
    if (voice) utterance.voice = voice;
    utterance.lang = voice?.lang ?? (config.language === "ar" ? "ar-AE" : "en-US");
    utterance.onstart = () => setAvatar({ type: "speak-start" });
    utterance.onboundary = (event) => setSpeakPulse(0.35 + ((event.charIndex % 7) / 10));
    utterance.onend = finish;
    utterance.onerror = finish;
    window.speechSynthesis.speak(utterance);
  }, [config, premiumVoice, sessionId, setAvatar, stopSpeech]);

  useEffect(() => {
    void speak(greeting).then(() => undefined);
    return () => stopSpeech();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    warned.current = false;
    setRemaining(QUESTION_SECONDS);
    const id = window.setInterval(() => {
      setRemaining((value) => {
        const next = value - 1;
        if (next === 30 && !warned.current) {
          warned.current = true;
          toast.warning(copy.timeWarning);
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [copy.timeWarning, currentQuestion]);

  useEffect(() => {
    const node = areaRef.current;
    if (!node) return;
    node.style.height = "auto";
    node.style.height = Math.min(280, Math.max(120, node.scrollHeight)) + "px";
  }, [answer, interim]);

  function stopMic() {
    try { recRef.current?.stop(); } catch { /* ignore */ }
    recRef.current = null;
    setListening(false);
    setAvatar({ type: "listen-end" });
  }

  function toggleMic() {
    const Ctor = recognitionCtor();
    if (!Ctor) {
      setMicNote(copy.noMic);
      return;
    }
    if (listening) {
      stopMic();
      return;
    }
    stopSpeech();
    const rec = new Ctor();
    rec.lang = recognitionLang(config.language, navigator.language);
    rec.continuous = true;
    rec.interimResults = true;
    committedRef.current = answer;
    rec.onresult = (event) => {
      let finals = "";
      let live = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const result = event.results[i]!;
        if (result.isFinal) finals += " " + result[0].transcript;
        else live += result[0].transcript;
      }
      if (finals.trim()) {
        committedRef.current = mergeTranscript(committedRef.current, finals, "");
        setAnswer(committedRef.current);
      }
      setInterim(live.trim());
    };
    rec.onerror = (event) => {
      if (event.error === "not-allowed" || event.error === "service-not-allowed") setMicNote(copy.micBlocked);
      else if (event.error === "no-speech") setMicNote(copy.noSpeech);
      else setMicNote(copy.micStartFail);
    };
    rec.onend = () => {
      setListening(false);
      recRef.current = null;
      setInterim("");
      setAvatar({ type: "listen-end" });
    };
    try {
      rec.start();
      recRef.current = rec;
      setMicNote(null);
      setListening(true);
      setAvatar({ type: "listen-start" });
    } catch {
      setMicNote(copy.micStartFail);
    }
  }

  async function submit(skipped = false) {
    if (busy) return;
    stopMic();
    stopSpeech();
    const text = skipped ? "" : mergeTranscript(answer, "", interim);
    if (index < 0) {
      setIndex(0);
      setAnswer("");
      setInterim("");
      await speak(questions[0] ?? greeting);
      return;
    }
    const item: Item = { kind: followUp ? "followup" : "main", question: currentQuestion, answer: text };
    const nextItems = [...items, item];
    setItems(nextItems);
    setAnswer("");
    setInterim("");
    if (followUp) {
      setFollowUp(null);
      if (index + 1 >= questions.length) {
        onEnd(nextItems);
        return;
      }
      setIndex(index + 1);
      await speak(questions[index + 1]!);
      return;
    }
    setBusy(true);
    setAvatar({ type: "think-start" });
    try {
      const result = await callApi<{ askFollowUp: boolean; followUp: string | null }>({
        action: "followup",
        ...config,
        sessionId,
        question: currentQuestion,
        answer: text,
      });
      if (result.askFollowUp && result.followUp) {
        setFollowUp(result.followUp);
        await speak(result.followUp);
        return;
      }
    } catch {
      /* continue without a follow-up */
    } finally {
      setBusy(false);
      setAvatar({ type: "think-end" });
    }
    if (index + 1 >= questions.length) {
      onEnd(nextItems);
      return;
    }
    setIndex(index + 1);
    await speak(questions[index + 1]!);
  }

  const labels: Record<InterviewerState, string> = {
    idle: copy.idle,
    speaking: copy.speaking,
    listening: copy.listening,
    thinking: copy.thinking,
  };
  const urgent = remaining <= 30;
  const visibleAnswer = mergeTranscript(answer, "", interim);

  return (
    <section className="bg-navy-950 text-sand-50">
      <div className="mx-auto grid max-w-7xl gap-5 px-3 py-5 sm:px-6 lg:grid-cols-[1.1fr_0.9fr] lg:py-8">
        <div>
          <InterviewAvatar state={busy ? "thinking" : state} reducedMotion={reducedMotion} speakPulse={speakPulse} caption={caption} alt={copy.avatarAlt} stateLabel={labels[busy ? "thinking" : state]} />
          <p className="mt-3 text-sm text-sand-50/70">David Mercer · {copy.aiRole}</p>
          <p aria-live="polite" className="mt-3 rounded-2xl bg-black/50 px-4 py-3 text-sm leading-relaxed sm:text-base">{caption}</p>
        </div>
        <div className="rounded-3xl bg-white/5 p-4 ring-1 ring-white/10 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="m-0 text-sm font-semibold text-gold-500">{progressLabel}</p>
            <p className={"m-0 flex items-center gap-1.5 rounded-full px-3 py-1 font-mono text-sm font-bold " + (urgent ? "bg-red-600 text-white" : "bg-black/40")}><Timer className="size-4" /> {clock(Math.max(0, remaining))}</p>
          </div>
          {urgent && remaining > 0 && <p className="mt-2 text-xs text-gold-500">{copy.wrapUp}</p>}
          {remaining <= 0 && <p className="mt-2 text-xs text-gold-500">{copy.timeUp}</p>}
          <label className="mt-4 grid gap-2 text-xs font-semibold tracking-wide text-sand-50/60 uppercase">{copy.yourAnswer}
            <textarea
              ref={areaRef}
              value={visibleAnswer}
              onChange={(event) => { setAnswer(event.target.value); setInterim(""); }}
              placeholder={copy.typePlaceholder}
              className="min-h-[120px] w-full resize-none rounded-2xl border border-white/10 bg-navy-900 px-4 py-3 text-sm font-normal tracking-normal text-sand-50 normal-case outline-none focus:ring-2 focus:ring-gold-600"
            />
          </label>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button type="button" onClick={toggleMic} className={"inline-flex items-center gap-2 rounded-full px-4 py-2 text-sm font-semibold " + (listening ? "bg-emerald-600 text-white" : "bg-gold-600 text-navy-950")}>
              {listening ? <MicOff className="size-4" /> : <Mic className="size-4" />} {listening ? copy.stopMic : copy.tapSpeak}
            </button>
            <button type="button" onClick={() => void speak(currentQuestion)} className="inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-sm font-semibold"><Volume2 className="size-4" /> {copy.repeat}</button>
            <button type="button" onClick={() => void submit(true)} className="inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-sm font-semibold"><SkipForward className="size-4" /> {copy.skip}</button>
            <button type="button" disabled={busy} onClick={() => void submit(false)} className="inline-flex items-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-navy-900 disabled:opacity-40"><Send className="size-4" /> {index < 0 ? copy.beginQuestions : copy.submitAnswer}</button>
          </div>
          <p className="mt-3 text-xs text-sand-50/60">{listening ? copy.micLive : copy.micIdle}{micNote ? " · " + micNote : ""}</p>
          {!speechSynthesisAvailable() && <p className="mt-2 text-xs text-gold-500">{copy.noSpeechSynth}</p>}
        </div>
      </div>
    </section>
  );
}

function ScorecardView({ report, config, paid, onRestart }: { report: Scorecard; config: { industry: string; role: string; level: Level; language: "en" | "ar" }; paid: boolean; onRestart: () => void }) {
  const copy = interviewCopy(config.language);
  const bandLabel = copy.bands[report.band as keyof typeof copy.bands] ?? report.band;
  async function downloadPdf() {
    const blob = await generateInterviewPdf(report, config.language, `${config.role} · ${config.industry}`);
    await deliverFile(blob, "cv-gulf-pro-interview-scorecard.pdf");
  }
  return (
    <>
      <section className="bg-navy-950 text-sand-50">
        <div className="mx-auto max-w-6xl px-6 py-12">
          <p className="m-0 text-[11px] font-semibold tracking-widest text-gold-500 uppercase">{copy.scorecardEyebrow}</p>
          <h1 className="font-display mt-2 text-4xl sm:text-5xl">{report.overallScore}<span className="text-xl text-sand-50/50">/100</span> · {bandLabel}</h1>
          <p className="text-sand-50/70">{config.industry}{config.role ? " · " + config.role : ""} · {copy.levels[config.level]}</p>
        </div>
      </section>
      <main className="mx-auto grid max-w-6xl gap-6 px-6 py-10">
        <div className="grid gap-6 md:grid-cols-2">
          <article className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-black/5">
            <h2 className="font-display m-0 flex items-center gap-2 text-2xl"><Trophy className="size-5 text-emerald-700" /> {copy.strengths}</h2>
            <ul className="mt-4 grid gap-3 p-0">{report.strengths.map((item) => <li key={item} className="flex list-none gap-3 text-sm leading-relaxed"><Check className="mt-0.5 size-4 shrink-0 text-emerald-700" />{item}</li>)}</ul>
          </article>
          <article className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-black/5">
            <h2 className="font-display m-0 flex items-center gap-2 text-2xl"><Sparkles className="size-5 text-gold-700" /> {copy.fixes}</h2>
            <ul className="mt-4 grid gap-3 p-0">{report.fixes.map((item) => <li key={item} className="flex list-none gap-3 text-sm leading-relaxed"><ArrowRight className="mt-0.5 size-4 shrink-0 text-gold-700" />{item}</li>)}</ul>
          </article>
        </div>
        <article className="rounded-3xl bg-sand-100 p-6 ring-1 ring-black/5">
          <h2 className="font-display m-0 text-2xl">{copy.practicePlan}</h2>
          <p className="mt-3 text-sm leading-relaxed">{report.practicePlan}</p>
        </article>
        {report.questions.map((item, index) => (
          <article key={index} className="rounded-3xl bg-white p-6 shadow-sm ring-1 ring-black/5">
            <p className="m-0 text-[11px] font-semibold tracking-widest text-gold-700 uppercase">{copy.answerLabel.replace("{n}", String(index + 1))}</p>
            <h3 className="font-display mt-2 text-2xl">{item.question}</h3>
            <blockquote className="mt-3 rounded-2xl bg-sand-50 px-4 py-3 text-sm leading-relaxed">“{item.answer || copy.emptyAnswer}”</blockquote>
            {item.shortAnswer && <p className="mt-2 text-sm font-semibold text-red-700">{copy.shortAnswerCallout}</p>}
            <div className="mt-4 grid gap-2 sm:grid-cols-5 text-xs">
              {([
                [copy.relevance, item.scores.relevance],
                [copy.structure, item.scores.structure],
                [copy.specificity, item.scores.specificity],
                [copy.communication, item.scores.communication],
                [copy.roleFit, item.scores.roleFit],
              ] as const).map(([label, value]) => (
                <div key={label} className="rounded-xl bg-sand-50 px-3 py-2"><span className="block text-navy-900/60">{label}</span><strong>{value}/10</strong></div>
              ))}
            </div>
            <p className="mt-4 text-sm"><strong>{copy.whatStrong}:</strong> {item.strong}</p>
            <p className="text-sm"><strong>{copy.whatMissing}:</strong> {item.missing}</p>
            <p className="text-sm"><strong>{copy.modelAnswer}:</strong> {item.modelAnswer}</p>
          </article>
        ))}
        <div className="flex flex-wrap justify-center gap-3">
          {paid && <button type="button" onClick={() => void downloadPdf()} className="inline-flex items-center gap-2 rounded-xl bg-gold-600 px-6 py-3 text-sm font-semibold text-navy-950"><Download className="size-4" /> {copy.downloadPdf}</button>}
          <button type="button" onClick={onRestart} className="inline-flex items-center gap-2 rounded-xl bg-navy-900 px-6 py-3 text-sm font-semibold text-sand-50"><RotateCcw className="size-4" /> {copy.newInterview}</button>
        </div>
        <p className="text-center text-xs text-navy-900/50">{copy.practiceOnly}</p>
      </main>
    </>
  );
}
