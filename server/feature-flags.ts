import { DEFAULT_FEATURE_FLAGS, type FeatureFlags } from "../src/lib/plan-config.js";
import { json } from "./http.js";

function envBool(key: string): boolean {
  const val = process.env[key]?.trim().toLowerCase();
  return val === "true" || val === "1" || val === "on";
}

export function getFeatureFlags(): FeatureFlags {
  return {
    overstayGuide: envBool("FF_OVERSTAY_GUIDE") || DEFAULT_FEATURE_FLAGS.overstayGuide,
    platinumWaitlist: envBool("FF_PLATINUM_WAITLIST") || DEFAULT_FEATURE_FLAGS.platinumWaitlist,
    usageLimits: envBool("FF_USAGE_LIMITS") || DEFAULT_FEATURE_FLAGS.usageLimits,
    botProtection: envBool("FF_BOT_PROTECTION") || DEFAULT_FEATURE_FLAGS.botProtection,
  };
}

export async function flagsRoute(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return json({ error: "Method not allowed", code: "method" }, 405);
  }
  return new Response(JSON.stringify({
    ...getFeatureFlags(),
    turnstileSiteKey: process.env.TURNSTILE_SITE_KEY?.trim() || process.env.VITE_TURNSTILE_SITE_KEY?.trim() || "",
  }), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
