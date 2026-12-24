let currentToken = "";
let siteKey = "";
let botProtection = false;

export function setTurnstileToken(token: string) {
  currentToken = token;
}

export function getTurnstileToken() {
  return currentToken;
}

export function configureTurnstile(input: { botProtection: boolean; siteKey: string }) {
  botProtection = input.botProtection;
  siteKey = input.siteKey;
}

export function turnstileRequired() {
  return botProtection;
}

export function turnstileSiteKey() {
  return siteKey;
}

export function turnstileHeaders(): Record<string, string> {
  return currentToken ? { "x-turnstile-token": currentToken } : {};
}

export async function loadTurnstileConfig() {
  try {
    const response = await fetch("/api/flags", { credentials: "same-origin" });
    if (!response.ok) return;
    const data = (await response.json()) as { botProtection?: boolean; turnstileSiteKey?: string };
    configureTurnstile({ botProtection: Boolean(data.botProtection), siteKey: data.turnstileSiteKey || "" });
  } catch {
    /* keep defaults */
  }
}
