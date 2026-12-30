const BASE_CSP = "default-src 'self'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' data: blob: https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'";

export function contentSecurityPolicy(vercelEnv = process.env.VERCEL_ENV): string {
  if (vercelEnv !== "preview") return BASE_CSP;
  return BASE_CSP
    .replace("https://challenges.cloudflare.com; style-src", "https://challenges.cloudflare.com https://vercel.live; style-src")
    .replace("https://challenges.cloudflare.com; frame-src", "https://challenges.cloudflare.com https://vercel.live wss://ws-us3.pusher.com; frame-src")
    .replace("frame-src https://challenges.cloudflare.com;", "frame-src https://challenges.cloudflare.com https://vercel.live;");
}

export const config = {
  matcher: ["/", "/:path*"],
};

export default function middleware(request?: Request) {
  const headers = new Headers();
  headers.set("x-middleware-next", "1");
  headers.set("Content-Security-Policy", contentSecurityPolicy(process.env.VERCEL_ENV));
  try {
    if (request && new URL(request.url).pathname === "/jobs") {
      headers.set("Link", "</images/dubai-difc-parallax.webp>; rel=preload; as=image; type=image/webp");
    }
  } catch {
    // Ignore malformed URLs and continue with security headers only.
  }
  return new Response(null, { headers });
}
