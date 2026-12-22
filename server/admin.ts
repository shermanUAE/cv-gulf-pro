import { z } from "zod";
import { readCurrentUser } from "./auth.js";
import { getCostOverview, setBreakerState } from "./ai-metering.js";
import { listGuideFacts, upsertGuideFact } from "./guide-facts.js";
import { json } from "./http.js";
import { getPlanConfig, updatePlanConfig } from "./plan-config.js";
import { listWaitlistEntries } from "./platinum.js";
import { adjustUserQuota, grantCreditsToUser, listTrackedUsers, setUserSuspension } from "./usage.js";

function adminEmails(): Set<string> {
  const raw = process.env.ADMIN_EMAILS?.trim() || "";
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

async function requireAdmin(request: Request): Promise<{ ok: true; email: string } | { ok: false; response: Response }> {
  const user = await readCurrentUser(request);
  if (!user) {
    return { ok: false, response: json({ error: "Authentication required", code: "unauthorized" }, 401) };
  }
  const allowed = adminEmails();
  if (allowed.size === 0 || !allowed.has(user.email.toLowerCase())) {
    return { ok: false, response: json({ error: "Admin access required", code: "forbidden" }, 403) };
  }
  return { ok: true, email: user.email };
}

function csvEscape(val: string): string {
  const s = String(val ?? "");
  if (s.includes(",") || s.includes('"') || s.includes("\n")) {
    return `"${s.replaceAll('"', '""')}"`;
  }
  return s;
}

export async function adminRoute(request: Request, subpath: string): Promise<Response> {
  const auth = await requireAdmin(request);
  if (!auth.ok) return auth.response;

  if (subpath === "/overview" && request.method === "GET") {
    const [cost, config, waitlist, facts] = await Promise.all([
      getCostOverview(),
      getPlanConfig(),
      listWaitlistEntries(),
      listGuideFacts(),
    ]);
    const interestCounts: Record<string, number> = {};
    for (const row of waitlist) {
      for (const interest of row.interests) {
        interestCounts[interest] = (interestCounts[interest] || 0) + 1;
      }
    }
    return json({
      admin: auth.email,
      cost,
      planConfig: config,
      waitlistSummary: {
        total: waitlist.length,
        confirmed: waitlist.filter((w) => w.confirmed).length,
        interestCounts,
      },
      guideFactsCount: facts.length,
      trackedUsersCount: listTrackedUsers().length,
    });
  }

  if (subpath === "/breaker" && request.method === "POST") {
    const schema = z.object({ paused: z.boolean(), reason: z.string().max(160).optional() }).strict();
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: "Invalid payload", code: "validation_error" }, 400);
    const state = await setBreakerState(parsed.data.paused, parsed.data.reason || `manual_by_${auth.email}`);
    console.info("[admin-audit]", { admin: auth.email, action: "breaker_toggle", paused: state.paused });
    return json({ ok: true, breaker: state });
  }

  if (subpath === "/waitlist" && request.method === "GET") {
    const entries = await listWaitlistEntries();
    return json({
      entries: entries.map(({ confirmToken: _t, ...rest }) => rest),
    });
  }

  if (subpath === "/waitlist.csv" && request.method === "GET") {
    const entries = await listWaitlistEntries();
    const header = ["id", "name", "email", "phone", "location_status", "interests", "confirmed", "created_at"].join(",");
    const rows = entries.map((e) =>
      [e.id, e.name, e.email, e.phone, e.locationStatus, e.interests.join(";"), String(e.confirmed), e.createdAt]
        .map(csvEscape)
        .join(","),
    );
    return new Response([header, ...rows].join("\n"), {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="platinum-waitlist.csv"',
      },
    });
  }

  if (subpath === "/guide-facts" && request.method === "GET") {
    return json({ facts: await listGuideFacts() });
  }

  if (subpath === "/guide-facts" && request.method === "POST") {
    const schema = z
      .object({
        id: z.string().min(2).max(80),
        topic: z.string().trim().min(3).max(200),
        figure: z.string().trim().min(3).max(800),
        sourceUrl: z.string().url(),
        authority: z.string().trim().min(2).max(160),
      })
      .strict();
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: "Invalid guide fact payload", code: "validation_error" }, 400);
    const updated = await upsertGuideFact({
      ...parsed.data,
      verifiedAt: new Date().toISOString(),
      verifiedBy: auth.email,
    });
    console.info("[admin-audit]", { admin: auth.email, action: "guide_fact_upsert", id: parsed.data.id });
    return json({ ok: true, facts: updated });
  }

  if (subpath === "/plan-config" && request.method === "POST") {
    const schema = z
      .object({
        memberPriceAed: z.number().positive().optional(),
        extraMockInterviewAed: z.number().positive().optional(),
        platinumPriceAed: z.number().positive().optional(),
        cvLifetimeCap: z.number().int().positive().optional(),
        coverLetterLifetimeCap: z.number().int().positive().optional(),
        dailyAiCvCoverLimit: z.number().int().positive().optional(),
        dailyAiInsightsLimit: z.number().int().positive().optional(),
        visitorFreeGuideDownloads: z.number().int().nonnegative().optional(),
        paidGuideDownloads: z.number().int().nonnegative().optional(),
        creditPack25PriceAed: z.number().positive().optional(),
        creditPack25PriceUsd: z.number().positive().optional(),
        extraMockInterviewUsd: z.number().positive().optional(),
        creditPack25Credits: z.number().int().positive().optional(),
        aiReservePct: z.number().min(0).max(100).optional(),
        avgAiCostAlertAed: z.number().positive().optional(),
      })
      .strict();
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: "Invalid plan_config update", code: "validation_error" }, 400);
    const merged = await updatePlanConfig(parsed.data);
    console.info("[admin-audit]", { admin: auth.email, action: "plan_config_update" });
    return json({ ok: true, planConfig: merged });
  }

  if (subpath === "/users" && request.method === "GET") {
    const query = new URL(request.url).searchParams.get("q")?.trim().toLowerCase() || "";
    const users = listTrackedUsers().filter(
      (u) => !query || u.email.toLowerCase().includes(query) || u.userId.toLowerCase().includes(query),
    );
    return json({ users });
  }

  if (subpath === "/users/action" && request.method === "POST") {
    const schema = z
      .object({
        userId: z.string().min(2).max(120),
        action: z.enum(["suspend", "unsuspend", "grant_credits", "adjust_quota"]),
        credits: z.number().int().positive().max(1000).optional(),
        customCvCap: z.number().int().positive().max(10000).optional(),
        customCoverLetterCap: z.number().int().positive().max(10000).optional(),
      })
      .strict();
    const parsed = schema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) return json({ error: "Invalid user action", code: "validation_error" }, 400);
    const { userId, action } = parsed.data;
    let updated;
    if (action === "suspend") updated = await setUserSuspension(userId, true);
    else if (action === "unsuspend") updated = await setUserSuspension(userId, false);
    else if (action === "grant_credits") updated = await grantCreditsToUser(userId, parsed.data.credits ?? 25);
    else updated = await adjustUserQuota(userId, { customCvCap: parsed.data.customCvCap, customCoverLetterCap: parsed.data.customCoverLetterCap });
    console.info("[admin-audit]", { admin: auth.email, action, userId });
    return json({ ok: true, user: updated });
  }

  return json({ error: "Not found", code: "not_found" }, 404);
}
