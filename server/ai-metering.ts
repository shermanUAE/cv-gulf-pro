import { getPlanConfig } from "./plan-config.js";
import { getDailyCounter, incrementDailyCounter, redisGetJson, redisSetJson, uaeDateKey } from "./ratelimit.js";

export interface AiCostEntry {
  id: string;
  userId: string;
  endpoint: string;
  costUnits: number;
  costAed: number;
  createdAt: string;
}

export interface BreakerState {
  paused: boolean;
  reason?: string;
  trippedAt?: string;
}

const BREAKER_KEY = "ai_breaker:state";
const LEDGER_KEY = "ai_cost:ledger";
const ALERT_SENT_KEY = "ai_alert:sent";

let localBreaker: BreakerState = { paused: false };
let localLedger: AiCostEntry[] = [];
let localCreditPackSalesAed = 0;
let localPaidMemberIds = new Set<string>();
const alertsSentToday = new Set<string>();

export function getGlobalDailyBudgetUnits(): number {
  const raw = Number(process.env.GLOBAL_DAILY_AI_BUDGET);
  return Number.isFinite(raw) && raw > 0 ? raw : 5000;
}

export function getPerUserDailyBudgetUnits(): number {
  const raw = Number(process.env.PER_USER_DAILY_AI_BUDGET);
  return Number.isFinite(raw) && raw > 0 ? raw : 60;
}

export function getMonthlyProviderLimitAed(): number {
  const raw = Number(process.env.AI_PROVIDER_MONTHLY_LIMIT_AED);
  return Number.isFinite(raw) && raw > 0 ? raw : 2000;
}

export async function sendOwnerAlertEmail(subject: string, text: string): Promise<boolean> {
  const to = process.env.OWNER_ALERT_EMAIL?.trim() || "support@cvgulfpro.com";
  const resendKey = process.env.RESEND_API_KEY?.trim();
  console.warn("[owner-alert]", { subject, to });
  if (!resendKey) return false;
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${resendKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        from: process.env.RESEND_FROM_EMAIL?.trim() || "alerts@cvgulfpro.com",
        to: [to],
        subject: `[CV Gulf Pro Alert] ${subject}`,
        text,
      }),
      signal: AbortSignal.timeout(5000),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function getBreakerState(): Promise<BreakerState> {
  const remote = await redisGetJson<BreakerState>(BREAKER_KEY).catch(() => null);
  return remote ?? localBreaker;
}

export async function setBreakerState(paused: boolean, reason?: string): Promise<BreakerState> {
  const next: BreakerState = {
    paused,
    reason,
    trippedAt: paused ? new Date().toISOString() : undefined,
  };
  localBreaker = next;
  await redisSetJson(BREAKER_KEY, next).catch(() => undefined);
  return next;
}

export async function checkGlobalAndUserBudget(userId: string): Promise<{ allowed: boolean; message?: string; code?: string }> {
  const state = await getBreakerState();
  if (state.paused) {
    return {
      allowed: false,
      code: "ai_breaker_paused",
      message: "Our AI tools are temporarily paused for maintenance. Please try again shortly.",
    };
  }

  const globalBudget = getGlobalDailyBudgetUnits();
  const perUserBudget = getPerUserDailyBudgetUnits();
  let globalUsed = 0;
  let userUsed = 0;

  try {
    globalUsed = await getDailyCounter("global_ai_spend", "all");
    if (userId && userId !== "anonymous") {
      userUsed = await getDailyCounter("user_ai_spend", userId);
    }
  } catch {
    return {
      allowed: false,
      code: "redis_unavailable",
      message: "Our usage service is temporarily unavailable. Please try again in a moment.",
    };
  }

  if (globalUsed >= globalBudget) {
    await setBreakerState(true, "global_daily_budget_reached");
    const alertTag = `global_100:${uaeDateKey()}`;
    if (!alertsSentToday.has(alertTag)) {
      alertsSentToday.add(alertTag);
      await sendOwnerAlertEmail(
        "Global daily AI budget 100% reached — AI paused",
        `Global daily AI spend reached ${globalUsed} / ${globalBudget} units on ${uaeDateKey()} (UAE). AI endpoints are automatically paused until reset or manual override in /admin.`,
      );
    }
    return {
      allowed: false,
      code: "global_budget_exceeded",
      message: "Our AI service has reached today's capacity. Please try again shortly.",
    };
  }

  if (userId && userId !== "anonymous" && userUsed >= perUserBudget) {
    return {
      allowed: false,
      code: "user_budget_exceeded",
      message: "You have reached today's limit. It resets at midnight.",
    };
  }

  return { allowed: true };
}

/** Record successful AI call cost — NEVER called on failed generations */
export async function recordAiCost(input: {
  userId: string;
  endpoint: string;
  costUnits: number;
  costAed?: number;
  isPaidMember?: boolean;
}): Promise<void> {
  const costAed = input.costAed ?? Number((input.costUnits * 0.08).toFixed(4));
  const entry: AiCostEntry = {
    id: crypto.randomUUID(),
    userId: input.userId,
    endpoint: input.endpoint,
    costUnits: input.costUnits,
    costAed,
    createdAt: new Date().toISOString(),
  };

  localLedger.push(entry);
  if (localLedger.length > 2000) localLedger = localLedger.slice(-2000);
  if (input.isPaidMember && input.userId) localPaidMemberIds.add(input.userId);

  const globalBudget = getGlobalDailyBudgetUnits();
  const nextGlobal = await incrementDailyCounter("global_ai_spend", "all", input.costUnits).catch(() => 0);
  if (input.userId && input.userId !== "anonymous") {
    await incrementDailyCounter("user_ai_spend", input.userId, input.costUnits).catch(() => 0);
  }

  const today = uaeDateKey();
  if (nextGlobal >= globalBudget * 0.8 && nextGlobal < globalBudget) {
    const tag = `global_80:${today}`;
    if (!alertsSentToday.has(tag)) {
      alertsSentToday.add(tag);
      await sendOwnerAlertEmail(
        "Global daily AI budget at 80%",
        `Global daily AI spend reached ${nextGlobal} / ${globalBudget} units (${Math.round((nextGlobal / globalBudget) * 100)}%) on ${today}.`,
      );
    }
  } else if (nextGlobal >= globalBudget) {
    await setBreakerState(true, "global_daily_budget_reached");
    const tag = `global_100:${today}`;
    if (!alertsSentToday.has(tag)) {
      alertsSentToday.add(tag);
      await sendOwnerAlertEmail(
        "Global daily AI budget 100% reached — AI paused",
        `Global daily AI spend reached ${nextGlobal} / ${globalBudget} units on ${today}. All AI endpoints are paused until reset or manual resume.`,
      );
    }
  }

  // Monthly low-funds warning at 80% of provider monthly limit
  const monthPrefix = today.slice(0, 7);
  const monthAed = localLedger
    .filter((e) => e.createdAt.startsWith(monthPrefix))
    .reduce((sum, e) => sum + e.costAed, 0);
  const monthlyLimit = getMonthlyProviderLimitAed();
  if (monthAed >= monthlyLimit * 0.8) {
    const tag = `monthly_80:${monthPrefix}`;
    if (!alertsSentToday.has(tag)) {
      alertsSentToday.add(tag);
      await sendOwnerAlertEmail(
        "Monthly AI spend reached 80% of provider limit",
        `Estimated monthly AI spend is ${monthAed.toFixed(2)} AED out of ${monthlyLimit} AED.`,
      );
    }
  }

  await redisSetJson(LEDGER_KEY, localLedger.slice(-500), 60 * 60 * 24 * 31).catch(() => undefined);
  void ALERT_SENT_KEY;
}

/** Detect provider insufficient-funds or quota error — trips breaker, emails owner, never consumes member quota */
export async function handleProviderFundingError(err: unknown, endpoint: string): Promise<boolean> {
  const msg = (err instanceof Error ? err.message : String(err ?? "")).toLowerCase();
  const isFundingError =
    msg.includes("insufficient_quota") ||
    msg.includes("insufficient funds") ||
    msg.includes("billing") ||
    msg.includes("credit balance") ||
    msg.includes("quota exceeded") ||
    msg.includes("402");
  if (!isFundingError) return false;

  await setBreakerState(true, "provider_insufficient_funds");
  await sendOwnerAlertEmail(
    "URGENT: AI provider insufficient funds / quota error",
    `Endpoint ${endpoint} returned a provider funding/quota error. Global AI breaker has been tripped automatically and the member's quota was NOT consumed.`,
  );
  return true;
}

export function recordCreditPackSale(amountAed: number) {
  localCreditPackSalesAed += amountAed;
}

export async function getCostOverview() {
  const config = await getPlanConfig();
  const remoteLedger = await redisGetJson<AiCostEntry[]>(LEDGER_KEY).catch(() => null);
  const ledger = remoteLedger && remoteLedger.length > localLedger.length ? remoteLedger : localLedger;
  const today = uaeDateKey();
  const breaker = await getBreakerState();
  const globalTodayUnits = await getDailyCounter("global_ai_spend", "all").catch(() => 0);

  const byDay = new Map<string, { units: number; aed: number; calls: number }>();
  const byUser = new Map<string, { units: number; aed: number; calls: number }>();
  let totalAed = 0;

  for (const row of ledger) {
    const day = row.createdAt.slice(0, 10);
    const d = byDay.get(day) ?? { units: 0, aed: 0, calls: 0 };
    d.units += row.costUnits;
    d.aed += row.costAed;
    d.calls += 1;
    byDay.set(day, d);

    const u = byUser.get(row.userId) ?? { units: 0, aed: 0, calls: 0 };
    u.units += row.costUnits;
    u.aed += row.costAed;
    u.calls += 1;
    byUser.set(row.userId, u);
    totalAed += row.costAed;
  }

  const paidMembersCount = Math.max(localPaidMemberIds.size, 1);
  const avgAiCostPerPaidMemberAed = Number((totalAed / paidMembersCount).toFixed(2));
  const aiReserveAed = Number(((localCreditPackSalesAed * config.aiReservePct) / 100).toFixed(2));

  return {
    today,
    breaker,
    globalTodayUnits,
    globalDailyBudgetUnits: getGlobalDailyBudgetUnits(),
    perUserDailyBudgetUnits: getPerUserDailyBudgetUnits(),
    totalLedgerCalls: ledger.length,
    totalSpendAed: Number(totalAed.toFixed(2)),
    paidMembersTracked: localPaidMemberIds.size,
    avgAiCostPerPaidMemberAed,
    avgAiCostAlertAed: config.avgAiCostAlertAed,
    avgAiCostAlertTriggered: avgAiCostPerPaidMemberAed > config.avgAiCostAlertAed,
    aiReservePct: config.aiReservePct,
    creditPackSalesAed: localCreditPackSalesAed,
    aiReserveAed,
    spendByDay: Array.from(byDay.entries()).map(([day, stats]) => ({ day, ...stats })),
    spendByUser: Array.from(byUser.entries())
      .map(([userId, stats]) => ({ userId, ...stats }))
      .sort((a, b) => b.aed - a.aed)
      .slice(0, 25),
  };
}

export function resetAiMeteringForTests() {
  localBreaker = { paused: false };
  localLedger = [];
  localCreditPackSalesAed = 0;
  localPaidMemberIds = new Set<string>();
  alertsSentToday.clear();
}
