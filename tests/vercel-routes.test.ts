import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = new URL("..", import.meta.url).pathname;
const vercel = JSON.parse(readFileSync(join(ROOT, "vercel.json"), "utf8")) as {
  rewrites: { source: string; destination: string }[];
};

const FRONTEND_ROUTES = [
  "/api/auth/signup",
  "/api/auth/login",
  "/api/auth/logout",
  "/api/auth/me",
  "/api/auth/verify",
  "/api/auth/resend-verification",
  "/api/auth/forgot-password",
  "/api/auth/reset-password",
  "/api/payments/paynow/initiate",
  "/api/payments/paynow/status",
  "/api/payments/addon/initiate",
  "/api/payments/addon/status",
  "/api/mock-interview",
  "/api/cv/draft",
  "/api/flags",
  "/api/usage/me",
  "/api/usage/terms-accept",
];

function listApiFiles(dir = join(ROOT, "api"), prefix = "api"): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) out.push(...listApiFiles(full, `${prefix}/${name}`));
    else if (name.endsWith(".ts")) out.push(`${prefix}/${name}`);
  }
  return out;
}

function rewriteMatches(source: string, route: string): boolean {
  const pattern = source
    .replace(/:path\*/g, "___PATHSTAR___")
    .replace(/:path/g, "___PATH___")
    .replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    .replace(/___PATHSTAR___/g, ".*")
    .replace(/___PATH___/g, "[^/]+");
  return new RegExp(`^${pattern}$`).test(route);
}

function hasSpecificSiblingFunctions(route: string, files: string[]): boolean {
  const parts = route.replace(/^\//, "").split("/");
  if (parts.length < 3) return false;
  const dir = parts.slice(0, -1).join("/");
  return files.some((file) => file.startsWith(`${dir}/`) && !file.includes("["));
}

function fileMatches(route: string, files: string[]): boolean {
  const relative = route.replace(/^\//, "");
  if (files.includes(`${relative}.ts`)) return true;
  const parts = relative.split("/");
  for (let i = parts.length - 1; i >= 1; i -= 1) {
    const catchAll = `${parts.slice(0, i).join("/")}/[...path].ts`;
    if (!files.includes(catchAll)) continue;
    // A nested folder with specific functions does not fall through to a parent catch-all.
    if (hasSpecificSiblingFunctions(route, files) && parts.length > i + 1) return false;
    return true;
  }
  return false;
}

function isReachableOnVercel(route: string, files: string[]): boolean {
  if (fileMatches(route, files)) return true;
  return vercel.rewrites.some((rewrite) => rewriteMatches(rewrite.source, route));
}

describe("Vercel routing for Tasks 1–8 frontend API routes", () => {
  const files = listApiFiles();

  it("keeps the Hobby plan at or under 12 serverless functions", () => {
    expect(files.length).toBeLessThanOrEqual(12);
  });

  it("exposes every new frontend-called API route through a function file or vercel.json rewrite", () => {
    const missing = FRONTEND_ROUTES.filter((route) => !isReachableOnVercel(route, files));
    expect(missing).toEqual([]);
    expect(isReachableOnVercel("/api/payments/paynow/status", files)).toBe(true);
    expect(vercel.rewrites.some((rewrite) => rewrite.source === "/api/payments/paynow/status")).toBe(true);
  });

  it("does not add a dedicated status function that would exceed the function budget", () => {
    expect(existsSync(join(ROOT, "api/payments/paynow/status.ts"))).toBe(false);
  });
});
