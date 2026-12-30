import { contentSecurityPolicy } from "./server/csp";

export const config = {
  matcher: ["/", "/:path*"],
};

export default function middleware() {
  const headers = new Headers();
  headers.set("x-middleware-next", "1");
  headers.set("Content-Security-Policy", contentSecurityPolicy(process.env.VERCEL_ENV));
  return new Response(null, { headers });
}
