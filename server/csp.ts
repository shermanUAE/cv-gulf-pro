const BASE_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' data: blob: https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

const PREVIEW_SCRIPT = " https://vercel.live";
const PREVIEW_CONNECT = " https://vercel.live wss://ws-us3.pusher.com";
const PREVIEW_FRAME = " https://vercel.live";

export function contentSecurityPolicy(vercelEnv = process.env.VERCEL_ENV): string {
  if (vercelEnv !== "preview") return BASE_CSP;
  return BASE_CSP
    .replace("https://challenges.cloudflare.com; style-src", `https://challenges.cloudflare.com${PREVIEW_SCRIPT}; style-src`)
    .replace("https://challenges.cloudflare.com; frame-src", `https://challenges.cloudflare.com${PREVIEW_CONNECT}; frame-src`)
    .replace("frame-src https://challenges.cloudflare.com;", `frame-src https://challenges.cloudflare.com${PREVIEW_FRAME};`);
}
