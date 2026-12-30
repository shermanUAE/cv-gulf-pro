import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import type { IncomingMessage, ServerResponse } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { loadEnv, type Plugin } from "vite";
import { defineConfig } from "vitest/config";
import { contentSecurityPolicy } from "./middleware";
import { route } from "./server/router";

const SPA_ROUTES = new Set([
  "/",
  "/builder",
  "/cover-letter",
  "/resignation-letter",
  "/insights",
  "/salary-guide",
  "/faq",
  "/jobs",
  "/support",
  "/uae-guide",
  "/dashboard",
  "/toolkit",
  "/applications",
  "/mock-interview",
  "/auth",
  "/login",
  "/signup",
  "/uae-overstay-fines",
  "/platinum",
  "/terms",
  "/privacy",
  "/refund",
  "/admin",
]);

function readBody(req: IncomingMessage) {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function apiPlugin(): Plugin {
  const handle = async (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => {
    if (!req.url?.startsWith("/api/")) {
      next();
      return;
    }
    try {
      const method = req.method ?? "GET";
      const body = method === "GET" || method === "HEAD" ? undefined : await readBody(req);
      const headers = new Headers();
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === "string") headers.set(key, value);
        else if (Array.isArray(value)) headers.set(key, value.join(", "));
      }
      const request = new Request(`http://127.0.0.1${req.url}`, {
        method,
        headers,
        body: body ? new Uint8Array(body) : undefined,
      });
      const response = await route(request);
      res.statusCode = response.status;
      const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() === "set-cookie") return;
        res.setHeader(key, value);
      });
      if (cookies.length) res.setHeader("set-cookie", cookies);
      res.end(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      console.error(error);
      res.statusCode = 500;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ error: "Server error", code: "upstream" }));
    }
  };
  return {
    name: "cv-gulf-api",
    configureServer(server) {
      server.middlewares.use(handle);
    },
    configurePreviewServer(server) {
      server.middlewares.use((_req, res, next) => {
        res.setHeader("Content-Security-Policy", contentSecurityPolicy(process.env.VERCEL_ENV || "production"));
        res.setHeader("Strict-Transport-Security", "max-age=63072000; includeSubDomains; preload");
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("X-Frame-Options", "DENY");
        res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
        res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()");
        next();
      });
      server.middlewares.use(handle);
      server.middlewares.use((req, res, next) => {
        const pathname = (req.url || "/").split("?")[0] || "/";
        if (pathname.startsWith("/api/") || SPA_ROUTES.has(pathname)) {
          next();
          return;
        }
        const file = join(server.config.root, "dist", pathname);
        if (existsSync(file)) {
          next();
          return;
        }
        const notFound = join(server.config.root, "dist", "404.html");
        res.statusCode = 404;
        res.setHeader("content-type", "text/html; charset=utf-8");
        res.end(existsSync(notFound) ? readFileSync(notFound) : "Page not found");
      });
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  if (env.XAI_API_KEY && !process.env.XAI_API_KEY) process.env.XAI_API_KEY = env.XAI_API_KEY;
  if (env.XAI_MODEL && !process.env.XAI_MODEL) process.env.XAI_MODEL = env.XAI_MODEL;
  return {
    plugins: [react(), tailwindcss(), apiPlugin()],
    build: { sourcemap: true },
    test: {
      environment: "node",
      include: ["tests/**/*.test.ts"],
      testTimeout: 120_000,
      hookTimeout: 120_000,
    },
  };
});
