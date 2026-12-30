import { randomBytes } from "node:crypto";
import { getFeatureFlags } from "./feature-flags.js";
import { redisGetJson, redisSetJson } from "./ratelimit.js";
import { checkResourceEntitlement, getOrCreateUserUsage, recordSuccessfulUsage, rollbackMockInterviewUsage } from "./usage.js";

export const INTERVIEW_SESSION_TTL_MS = 45 * 60 * 1000;
export const INTERVIEW_TURN_CAP = 40;
export const INTERVIEW_FOLLOW_UP_CAP = 2;

export type InterviewSessionState = "active" | "scoring" | "scored";

export interface InterviewSession {
  id: string;
  userId: string;
  email: string;
  startedAt: number;
  turnCount: number;
  state: InterviewSessionState;
  scorecardIssued: boolean;
  industry: string;
  role: string;
  level: string;
  followUpCount: number;
  language: "en" | "ar";
}

const memory = new Map<string, InterviewSession>();
const userLocks = new Map<string, Promise<void>>();

function sessionKey(id: string) {
  return `interview_session:${id}`;
}

async function withUserLock<T>(userId: string, fn: () => Promise<T>): Promise<T> {
  const previous = userLocks.get(userId) ?? Promise.resolve();
  let release: () => void = () => undefined;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  userLocks.set(userId, previous.then(() => current));
  await previous;
  try {
    return await fn();
  } finally {
    release();
    if (userLocks.get(userId) === current) userLocks.delete(userId);
  }
}

async function saveSession(session: InterviewSession) {
  memory.set(session.id, session);
  const ttl = Math.max(1, Math.ceil((session.startedAt + INTERVIEW_SESSION_TTL_MS - Date.now()) / 1000) + 60);
  await redisSetJson(sessionKey(session.id), session, ttl).catch(() => undefined);
}

export async function abandonInterviewSession(session: InterviewSession) {
  memory.delete(session.id);
  await redisSetJson(sessionKey(session.id), { ...session, state: "scored", turnCount: session.turnCount }, 1).catch(() => undefined);
  if (getFeatureFlags().usageLimits) {
    await rollbackMockInterviewUsage(session.userId, session.email);
  }
}

export async function loadInterviewSession(id: string): Promise<InterviewSession | null> {
  const local = memory.get(id);
  if (local) return local;
  const remote = await redisGetJson<InterviewSession>(sessionKey(id)).catch(() => null);
  if (remote) memory.set(remote.id, remote);
  return remote;
}

export function sessionElapsedSeconds(session: InterviewSession, now = Date.now()): number {
  return Math.max(0, Math.min(45 * 60, Math.round((now - session.startedAt) / 1000)));
}

export function sessionExpired(session: InterviewSession, now = Date.now()): boolean {
  return now - session.startedAt > INTERVIEW_SESSION_TTL_MS;
}

export async function startInterviewSession(input: {
  userId: string;
  email: string;
  isPaidMember: boolean;
  industry: string;
  role: string;
  level: string;
  language?: "en" | "ar";
}): Promise<{ ok: true; session: InterviewSession } | { ok: false; status: number; code: string; message: string }> {
  return withUserLock(input.userId, async () => {
    const flags = getFeatureFlags();
    if (flags.usageLimits) {
      const entitlement = await checkResourceEntitlement({
        userId: input.userId,
        email: input.email,
        isPaidMember: input.isPaidMember,
        resource: "mock_interview",
      });
      if (!entitlement.allowed) {
        return {
          ok: false,
          status: 402,
          code: entitlement.code ?? "mock_interview_payment_required",
          message: entitlement.message ?? "Your included mock interview has been used.",
        };
      }
      await recordSuccessfulUsage({
        userId: input.userId,
        email: input.email,
        resource: "mock_interview",
        costUnits: 1,
      });
    } else {
      await getOrCreateUserUsage(input.userId, input.email);
    }

    const session: InterviewSession = {
      id: randomBytes(16).toString("base64url"),
      userId: input.userId,
      email: input.email,
      startedAt: Date.now(),
      turnCount: 0,
      state: "active",
      scorecardIssued: false,
      industry: input.industry,
      role: input.role,
      level: input.level,
      followUpCount: 0,
      language: input.language === "ar" ? "ar" : "en",
    };
    await saveSession(session);
    return { ok: true, session };
  });
}

export async function requireInterviewSession(input: {
  sessionId: string | undefined;
  userId: string;
}): Promise<{ ok: true; session: InterviewSession } | { ok: false; status: number; code: string; message: string }> {
  if (!input.sessionId) {
    return { ok: false, status: 400, code: "interview_session_required", message: "This interview session is missing. Start a new mock interview." };
  }
  const session = await loadInterviewSession(input.sessionId);
  if (!session || session.userId !== input.userId) {
    return { ok: false, status: 404, code: "interview_session_not_found", message: "This interview session was not found. Start a new mock interview." };
  }
  if (sessionExpired(session)) {
    return { ok: false, status: 410, code: "interview_session_expired", message: "This interview session expired after 45 minutes. Start a new mock interview." };
  }
  return { ok: true, session };
}

export async function recordInterviewTurn(session: InterviewSession): Promise<{ ok: true; session: InterviewSession } | { ok: false; status: number; code: string; message: string }> {
  if (session.turnCount >= INTERVIEW_TURN_CAP) {
    return { ok: false, status: 429, code: "interview_turn_cap", message: "This interview reached the 40-turn limit. Hang up to request your scorecard." };
  }
  session.turnCount += 1;
  await saveSession(session);
  return { ok: true, session };
}

export async function recordFollowUp(session: InterviewSession): Promise<{ ok: true; session: InterviewSession } | { ok: false; status: number; code: string; message: string }> {
  if ((session.followUpCount ?? 0) >= INTERVIEW_FOLLOW_UP_CAP) {
    return { ok: false, status: 429, code: "interview_followup_cap", message: "This interview already used its follow-up questions." };
  }
  session.followUpCount = (session.followUpCount ?? 0) + 1;
  await saveSession(session);
  return { ok: true, session };
}

export async function beginScorecard(session: InterviewSession): Promise<{ ok: true; session: InterviewSession } | { ok: false; status: number; code: string; message: string }> {
  if (session.scorecardIssued || session.state === "scored") {
    return { ok: false, status: 409, code: "interview_scorecard_already_issued", message: "A scorecard has already been issued for this interview." };
  }
  session.state = "scoring";
  await saveSession(session);
  return { ok: true, session };
}

export async function completeScorecard(session: InterviewSession, success: boolean) {
  if (success) {
    session.scorecardIssued = true;
    session.state = "scored";
  } else {
    session.state = "active";
  }
  await saveSession(session);
}

export async function expireInterviewSessionForTests(id: string, startedAt: number) {
  const session = await loadInterviewSession(id);
  if (!session) return;
  session.startedAt = startedAt;
  await saveSession(session);
}

export async function setInterviewTurnCountForTests(id: string, turnCount: number) {
  const session = await loadInterviewSession(id);
  if (!session) return;
  session.turnCount = turnCount;
  await saveSession(session);
}

export function resetInterviewSessionsForTests() {
  memory.clear();
  userLocks.clear();
}
