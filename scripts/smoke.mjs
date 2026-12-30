#!/usr/bin/env node

const base = (process.argv[2] || process.env.SMOKE_BASE_URL || "").replace(/\/$/, "");
if (!base) {
  console.error("Usage: node scripts/smoke.mjs <base-url>");
  process.exit(1);
}

const preview = process.env.SMOKE_EXPECT_PREVIEW_CSP === "1" || /\.vercel\.app$/i.test(new URL(base).hostname);
const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET?.trim();
const failures = [];

function headersFor(extra = {}) {
  const headers = { ...extra };
  if (bypass) headers["x-vercel-protection-bypass"] = bypass;
  return headers;
}

async function request(path) {
  const response = await fetch(base + path, { headers: headersFor(), redirect: "manual" });
  const body = Buffer.from(await response.arrayBuffer());
  return { response, body, type: response.headers.get("content-type") || "" };
}

function check(name, ok, detail) {
  if (ok) console.log(`ok  ${name}${detail ? ` — ${detail}` : ""}`);
  else {
    console.error(`fail  ${name}${detail ? ` — ${detail}` : ""}`);
    failures.push(name);
  }
}

function hasSecurityHeaders(response) {
  const csp = response.headers.get("content-security-policy") || "";
  return {
    csp,
    ok:
      Boolean(csp) &&
      (response.headers.get("strict-transport-security") || "").includes("max-age=") &&
      response.headers.get("x-content-type-options") === "nosniff" &&
      response.headers.get("x-frame-options") === "DENY" &&
      Boolean(response.headers.get("referrer-policy")) &&
      Boolean(response.headers.get("permissions-policy")),
  };
}

const home = await request("/");
check("/ returns 200 HTML", home.response.status === 200 && home.type.includes("text/html"), `${home.response.status} ${home.type}`);

const builder = await request("/builder");
check("/builder returns 200 HTML", builder.response.status === 200 && builder.type.includes("text/html"), `${builder.response.status} ${builder.type}`);

const html = home.body.toString("utf8");
const scriptMatch = html.match(/\/assets\/[^"']+\.js/);
check("homepage HTML references a JS asset", Boolean(scriptMatch), scriptMatch?.[0] || "none");
if (scriptMatch) {
  const asset = await request(scriptMatch[0]);
  check("static JS asset returns 200", asset.response.status === 200 && /javascript|ecmascript/.test(asset.type), `${asset.response.status} ${asset.type}`);
}

const image = await request("/images/hero-slider/01-emirates-palace-480.webp");
check("hero image returns 200", image.response.status === 200 && image.type.includes("image/webp"), `${image.response.status} ${image.type}`);

const robots = await request("/robots.txt");
check("/robots.txt returns 200", robots.response.status === 200, String(robots.response.status));

const health = await request("/api/health");
let healthOk = false;
try {
  healthOk = JSON.parse(health.body.toString("utf8")).ok === true;
} catch {
  healthOk = false;
}
check("/api/health returns 200 ok", health.response.status === 200 && healthOk, `${health.response.status} ${health.body.toString("utf8").slice(0, 120)}`);

const missing = await request("/this-path-should-404-cv-gulf-pro");
check("unknown path returns 404", missing.response.status === 404, String(missing.response.status));

const security = hasSecurityHeaders(home.response);
check("security headers including CSP are present", security.ok, security.csp || "missing CSP");
if (preview) {
  check("preview CSP allows vercel.live", security.csp.includes("https://vercel.live"), security.csp);
  check("preview CSP allows pusher", security.csp.includes("pusher.com"), security.csp);
} else {
  check("production CSP omits vercel.live", !security.csp.includes("vercel.live"), security.csp);
  check("production CSP omits pusher", !security.csp.includes("pusher.com"), security.csp);
}

if (failures.length) {
  console.error(`Smoke failed: ${failures.join(", ")}`);
  process.exit(1);
}
console.log(`Smoke passed for ${base}`);
