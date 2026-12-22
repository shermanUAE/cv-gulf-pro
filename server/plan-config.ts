import { DEFAULT_PLAN_CONFIG, type PlanConfig } from "../src/lib/plan-config.js";
import { json } from "./http.js";
import { redisGetJson, redisSetJson } from "./ratelimit.js";

const CONFIG_KEY = "plan_config:overrides";
let localOverrides: Partial<PlanConfig> = {};

export async function getPlanConfig(): Promise<PlanConfig> {
  const remote = await redisGetJson<Partial<PlanConfig>>(CONFIG_KEY).catch(() => null);
  return {
    ...DEFAULT_PLAN_CONFIG,
    ...localOverrides,
    ...(remote ?? {}),
  };
}

export async function updatePlanConfig(patch: Partial<PlanConfig>): Promise<PlanConfig> {
  localOverrides = { ...localOverrides, ...patch };
  const merged = { ...DEFAULT_PLAN_CONFIG, ...localOverrides };
  await redisSetJson(CONFIG_KEY, localOverrides).catch(() => undefined);
  return merged;
}

export function resetPlanConfigForTests() {
  localOverrides = {};
}

export async function planConfigRoute(request: Request): Promise<Response> {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return json({ error: "Method not allowed", code: "method" }, 405);
  }
  const config = await getPlanConfig();
  return new Response(JSON.stringify(config), { status: 200, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
}
