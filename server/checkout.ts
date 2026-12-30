import { json } from "./http.js";

const GONE = {
  error: "This demo checkout endpoint has been retired. Use PayNow membership checkout.",
  code: "gone",
};

export async function createCheckoutRoute(request: Request) {
  if (request.method !== "POST") return json({ error: "Method not allowed", code: "method" }, 405);
  return json(GONE, 410);
}

export async function verifyCheckoutRoute(request: Request) {
  if (request.method !== "GET") return json({ error: "Method not allowed", code: "method" }, 405);
  return json(GONE, 410);
}
