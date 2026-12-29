import { json } from "./http.js";

/** Cron routes fail closed when CRON_SECRET is missing or the bearer token does not match. */
export function requireCronAuth(request: Request): Response | null {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) {
    return json({ error: "Cron is not configured.", code: "cron_not_configured" }, 503);
  }
  const header = request.headers.get("authorization") ?? "";
  if (header !== `Bearer ${secret}`) {
    return json({ error: "Unauthorized", code: "unauthorized" }, 401);
  }
  return null;
}
