import {
  bulletsRoute,
  draftRoute,
  insightsRoute,
  matchRoute,
  skillsRoute,
  summaryRoute,
  translateRoute,
} from "./cv-routes.js";
import { json } from "./http.js";
import { platformStatus } from "./status.js";
import { handleProviderFundingError, recordAiCost } from "./ai-metering.js";
import { guard, type GuardOptions } from "./guard.js";
import { recordSuccessfulUsage } from "./usage.js";

async function withAiGuard(
  request: Request,
  handler: (req: Request) => Promise<Response>,
  options: GuardOptions,
  endpoint: string,
  costUnits = 1,
): Promise<Response> {
  let decision;
  try {
    decision = await guard(request, options);
  } catch (err) {
    console.error("[guard] fail closed:", err instanceof Error ? err.message : "unknown");
    return json({ error: "Our service is temporarily unavailable. Please try again in a moment.", code: "guard_failed" }, 503);
  }
  if (!decision.allowed) return decision.response;
  try {
    const res = await handler(request);
    if (res.ok && decision.flagActive && decision.user) {
      await recordAiCost({ userId: decision.user.id, endpoint, costUnits, isPaidMember: decision.user.unlocked });
      if (options.resource || options.aiBucket) {
        await recordSuccessfulUsage({
          userId: decision.user.id,
          email: decision.user.email,
          resource: options.resource ?? "cv",
          aiBucket: options.aiBucket,
          usedCredit: decision.willUseCredit,
          costUnits,
        });
      }
    }
    return res;
  } catch (err) {
    const tripped = await handleProviderFundingError(err, endpoint);
    if (tripped) {
      return json({ error: "Our AI service is temporarily busy. Please try again shortly.", code: "provider_unavailable" }, 503);
    }
    throw err;
  }
}


const routes: Record<string, (request: Request) => Promise<Response>> = {
  "/api/cv/draft": draftRoute,
  "/api/cv/summary": summaryRoute,
  "/api/cv/bullets": bulletsRoute,
  "/api/cv/skills": skillsRoute,
  "/api/cv/translate": translateRoute,
  "/api/cv/insights": insightsRoute,
  "/api/cv/match": matchRoute,
};

export async function route(request: Request) {
  const requestUrl = new URL(request.url);
  const rewrittenPath = requestUrl.searchParams.get("__cvgp_path");
  const pathname =
    (rewrittenPath !== null && /^\/(api\/(usage|admin|platinum|guide-facts|mock-interview)|api\/payments\/(addon|paynow)|api\/payments\/paynow\/initiate)$/.test(requestUrl.pathname.replace(/\/$/, ""))
      ? `${requestUrl.pathname.replace(/\/api\/payments\/paynow\/initiate$/, "/api/payments/paynow").replace(/\/$/, "")}/${rewrittenPath}`.replace(/\/$/, "")
      : requestUrl.pathname.replace(/\/$/, "")) || "/";
  if (pathname === "/api/health") {
    if (request.method !== "GET" && request.method !== "HEAD") {
      return json({ error: "Method not allowed", code: "method" }, 405);
    }
    return json(platformStatus());
  }
  if (pathname === "/api/cv/parse") {
    const { parseRoute } = await import("./parse-route.js");
    return withAiGuard(
      request,
      parseRoute,
      { requireAuth: true, alwaysRequireAuth: true, requireTurnstile: true, resource: "cv", aiBucket: "cv_cover", checkAiBreaker: true, rateLimit: { purpose: "ai_minute", limit: 10, windowSeconds: 60, failClosed: true } },
      pathname,
    );
  }
  if (pathname === "/api/flags") {
    const { flagsRoute } = await import("./feature-flags.js");
    return flagsRoute(request);
  }
  if (pathname === "/api/plan-config") {
    const { planConfigRoute } = await import("./plan-config.js");
    return planConfigRoute(request);
  }
  if (pathname === "/api/usage/me") {
    const { usageMeRoute } = await import("./usage.js");
    return usageMeRoute(request);
  }
  if (pathname === "/api/usage/record") {
    const { usageRecordRoute } = await import("./usage.js");
    return usageRecordRoute(request);
  }
  if (pathname === "/api/usage/terms-accept") {
    const { termsAcceptRoute } = await import("./usage.js");
    return termsAcceptRoute(request);
  }
  if (pathname === "/api/usage/visitor-free") {
    const { visitorFreeRoute } = await import("./usage.js");
    return visitorFreeRoute(request);
  }
  if (pathname === "/api/payments/addon/initiate") {
    try {
      const decision = await guard(request, { requireAuth: true, requireTurnstile: true, rateLimit: { purpose: "auth", limit: 10, windowSeconds: 60, failClosed: true } });
      if (!decision.allowed) return decision.response;
    } catch (err) {
      console.error("[guard] fail closed:", err instanceof Error ? err.message : "unknown");
      return json({ error: "Our service is temporarily unavailable. Please try again in a moment.", code: "guard_failed" }, 503);
    }
    const { addonInitiateRoute } = await import("./usage.js");
    return addonInitiateRoute(request);
  }
  if (pathname === "/api/payments/addon/webhook") {
    const { addonWebhookRoute } = await import("./usage.js");
    return addonWebhookRoute(request);
  }
  if (pathname === "/api/payments/addon/status") {
    const { addonStatusRoute } = await import("./usage.js");
    return addonStatusRoute(request);
  }
  if (pathname === "/api/mock-interview/recording") {
    const { mockInterviewRecordingRoute } = await import("./usage.js");
    return mockInterviewRecordingRoute(request);
  }
  if (pathname === "/api/guide-facts") {
    const { guideFactsRoute } = await import("./guide-facts.js");
    return guideFactsRoute(request);
  }
  if (pathname === "/api/guide-facts/ask") {
    const { guideFactsAskRoute } = await import("./guide-facts.js");
    return guideFactsAskRoute(request);
  }
  if (pathname === "/api/platinum/waitlist") {
    const { platinumWaitlistRoute } = await import("./platinum.js");
    return platinumWaitlistRoute(request);
  }
  if (pathname === "/api/platinum/confirm") {
    const { platinumConfirmRoute } = await import("./platinum.js");
    return platinumConfirmRoute(request);
  }
  if (pathname.startsWith("/api/admin/")) {
    const { adminRoute } = await import("./admin.js");
    return adminRoute(request, pathname.slice("/api/admin".length));
  }
  if (pathname === "/api/cron/verify-guide-facts") {
    const { verifyGuideFactsCronRoute } = await import("./guide-facts.js");
    return verifyGuideFactsCronRoute(request);
  }
  if (pathname === "/api/cron/cleanup-recordings") {
    const { cleanupRecordingsCronRoute } = await import("./usage.js");
    return cleanupRecordingsCronRoute(request);
  }
  if (pathname === "/api/cv/cover-letter") {
    const { coverLetterRoute } = await import("./cover-letter.js");
    return withAiGuard(request, coverLetterRoute, { requireAuth: true, requireTurnstile: true, resource: "cover_letter", aiBucket: "cv_cover", checkAiBreaker: true, rateLimit: { purpose: "ai_minute", limit: 10, windowSeconds: 60, failClosed: true } }, pathname);
  }
  if (pathname === "/api/cv/resignation") {
    const { resignationRoute } = await import("./resignation.js");
    return withAiGuard(
      request,
      resignationRoute,
      { requireAuth: true, alwaysRequireAuth: true, requireTurnstile: true, checkAiBreaker: true, rateLimit: { purpose: "ai_minute", limit: 10, windowSeconds: 60, failClosed: true } },
      pathname,
    );
  }
  if (pathname === "/api/cv/benchmarks") {
    const { benchmarksRoute } = await import("./benchmarks.js");
    return benchmarksRoute(request);
  }
  if (pathname === "/api/mock-interview") {
    const { mockInterviewRoute } = await import("./mock-interview.js");
    return withAiGuard(request, mockInterviewRoute, { requireAuth: true, requireTurnstile: true, checkAiBreaker: true, rateLimit: { purpose: "ai_minute", limit: 10, windowSeconds: 60, failClosed: true } }, pathname, 2);
  }
  if (pathname === "/api/networking-events") {
    const { networkingEventsRoute } = await import("./networking-events.js");
    return networkingEventsRoute(request);
  }
  if (pathname === "/api/applications") {
    const { applicationsRoute } = await import("./applications.js");
    return applicationsRoute(request);
  }
  if (pathname === "/api/support") {
    const { supportRoute } = await import("./support.js");
    return supportRoute(request);
  }
  if (pathname === "/api/auth/library") {
    const { libraryRoute } = await import("./library.js");
    return libraryRoute(request);
  }
  if (pathname === "/api/auth/signup" || pathname === "/api/auth/login" || pathname === "/api/auth/logout" || pathname === "/api/auth/me" || pathname === "/api/auth/unlock" || pathname === "/api/auth/verify" || pathname === "/api/auth/resend-verification" || pathname === "/api/auth/forgot-password" || pathname === "/api/auth/reset-password") {
    const { authRoute } = await import("./auth.js");
    const action = pathname.slice("/api/auth/".length) as "signup" | "login" | "logout" | "me" | "unlock" | "verify" | "resend-verification" | "forgot-password" | "reset-password";
    const protectedAuth = action === "signup" || action === "login" || action === "forgot-password" || action === "reset-password" || action === "resend-verification";
    if (protectedAuth) {
      try {
        const decision = await guard(request, { requireTurnstile: true, rateLimit: { purpose: "auth", limit: 20, windowSeconds: 60, failClosed: true } });
        if (!decision.allowed) return decision.response;
      } catch (err) {
        console.error("[guard] fail closed:", err instanceof Error ? err.message : "unknown");
        return json({ error: "Our service is temporarily unavailable. Please try again in a moment.", code: "guard_failed" }, 503);
      }
    }
    return authRoute(request, action);
  }
  if (pathname === "/api/payments/paynow/initiate") {
    try {
      const decision = await guard(request, { requireAuth: true, requireTurnstile: true, rateLimit: { purpose: "auth", limit: 10, windowSeconds: 60, failClosed: true } });
      if (!decision.allowed) return decision.response;
    } catch (err) {
      console.error("[guard] fail closed:", err instanceof Error ? err.message : "unknown");
      return json({ error: "Our service is temporarily unavailable. Please try again in a moment.", code: "guard_failed" }, 503);
    }
    const { paynowInitiateRoute } = await import("./payments-paynow.js");
    return paynowInitiateRoute(request);
  }
  if (pathname === "/api/payments/paynow/webhook") {
    const { paynowWebhookRoute } = await import("./payments-paynow.js");
    return paynowWebhookRoute(request);
  }
  if (pathname === "/api/payments/paynow/status") {
    const { paynowStatusRoute } = await import("./payments-paynow.js");
    return paynowStatusRoute(request);
  }
  if (pathname === "/api/checkout/create-session") {
    const { createCheckoutRoute } = await import("./checkout.js");
    return createCheckoutRoute(request);
  }
  if (pathname === "/api/checkout/verify") {
    const { verifyCheckoutRoute } = await import("./checkout.js");
    return verifyCheckoutRoute(request);
  }
  if (pathname === "/api/jobs/search") {
    const { searchJobsRoute } = await import("./jobs.js");
    return searchJobsRoute(request);
  }
  if (pathname === "/api/jobs/match") {
    const { matchJobsRoute } = await import("./jobs.js");
    return withAiGuard(
      request,
      matchJobsRoute,
      { requireAuth: false, requireTurnstile: true, checkAiBreaker: true, rateLimit: { purpose: "ai_minute", limit: 10, windowSeconds: 60, failClosed: true } },
      pathname,
    );
  }
  if (pathname === "/api/alerts/whatsapp") {
    const { whatsAppAlertRoute } = await import("./alerts.js");
    return whatsAppAlertRoute(request);
  }
  if (pathname === "/api/alerts/whatsapp-webhook") {
    const { whatsAppWebhookRoute } = await import("./alerts.js");
    return whatsAppWebhookRoute(request);
  }
  if (pathname === "/api/cron/job-alerts") {
    const { jobAlertsCronRoute } = await import("./alerts.js");
    return jobAlertsCronRoute(request);
  }
  const handler = routes[pathname];
  if (!handler) return json({ error: "Not found", code: "not_found" }, 404);
  const aiBucket = pathname === "/api/cv/insights" ? "insights" : "cv_cover";
  return withAiGuard(request, handler, { requireAuth: true, requireTurnstile: true, resource: "cv", aiBucket, checkAiBreaker: true, rateLimit: { purpose: "ai_minute", limit: 10, windowSeconds: 60, failClosed: true } }, pathname);
}
