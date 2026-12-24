import { randomBytes } from "node:crypto";

const MIN_SECRET_LENGTH = 32;

export class SigningSecretError extends Error {
  readonly code = "signing_secret_missing";
  constructor(message = "SESSION_SECRET or AUTH_SECRET must be set to at least 32 characters.") {
    super(message);
    this.name = "SigningSecretError";
  }
}

let ephemeralDevSecret: string | null = null;

export function isProductionRuntime(): boolean {
  if (process.env.CVGP_TEST_PRODUCTION === "true") return true;
  if (process.env.VITEST) return false;
  return process.env.VERCEL_ENV === "production" || process.env.NODE_ENV === "production";
}

function configuredSecret(): string {
  return process.env.SESSION_SECRET?.trim() || process.env.AUTH_SECRET?.trim() || "";
}

/** Shared HMAC / hash secret. Production fails closed when missing or shorter than 32 characters. */
export function getSigningSecret(): string {
  const secret = configuredSecret();
  if (secret.length >= MIN_SECRET_LENGTH) return secret;
  if (isProductionRuntime()) {
    throw new SigningSecretError(
      secret
        ? "SESSION_SECRET or AUTH_SECRET is shorter than 32 characters."
        : "SESSION_SECRET or AUTH_SECRET must be set to at least 32 characters in production.",
    );
  }
  if (secret.length > 0) {
    throw new SigningSecretError("SESSION_SECRET or AUTH_SECRET is shorter than 32 characters.");
  }
  if (!ephemeralDevSecret) ephemeralDevSecret = randomBytes(32).toString("hex");
  return ephemeralDevSecret;
}

export function resetSigningSecretForTests() {
  ephemeralDevSecret = null;
}

export function requireSigningSecretOrResponse(): { ok: true; secret: string } | { ok: false; error: SigningSecretError } {
  try {
    return { ok: true, secret: getSigningSecret() };
  } catch (error) {
    if (error instanceof SigningSecretError) return { ok: false, error };
    throw error;
  }
}
