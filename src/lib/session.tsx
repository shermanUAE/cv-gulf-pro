import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { turnstileHeaders } from "./turnstile";

export type SessionUser = { id: string; email: string; name: string; unlocked: boolean; emailVerified?: boolean };

type AuthApi = {
  user: SessionUser | null;
  ready: boolean;
  signup: (input: { name: string; email: string; password: string; locale?: "en" | "ar" }) => Promise<SessionUser & { verificationEmailSent?: boolean; message?: string }>;
  login: (input: { email: string; password: string }) => Promise<SessionUser>;
  logout: () => Promise<void>;
  unlock: () => Promise<SessionUser>;
  refresh: () => Promise<SessionUser | null>;
};

const AuthContext = createContext<AuthApi | null>(null);

async function send(path: string, body?: unknown) {
  const response = await fetch(path, {
    method: body ? "POST" : "GET",
    credentials: "include",
    headers: body ? { "content-type": "application/json", ...turnstileHeaders() } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = (await response.json().catch(() => ({}))) as {
    user?: SessionUser | null;
    error?: string;
    redirectUrl?: string;
    alreadyUnlocked?: boolean;
    reference?: string;
    message?: string;
    verificationEmailSent?: boolean;
  };
  if (!response.ok) throw new Error(payload.error || "Please try again.");
  return payload;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<SessionUser | null>(null);
  const [ready, setReady] = useState(false);

  async function refresh() {
    try {
      const payload = await send("/api/auth/me");
      const next = payload.user ?? null;
      setUser(next);
      return next;
    } catch {
      setUser(null);
      return null;
    }
  }

  useEffect(() => {
    let cancel = false;
    send("/api/auth/me")
      .then((payload) => {
        if (!cancel) setUser(payload.user ?? null);
      })
      .catch(() => {
        if (!cancel) setUser(null);
      })
      .finally(() => {
        if (!cancel) setReady(true);
      });
    return () => {
      cancel = true;
    };
  }, []);

  const api: AuthApi = {
    user,
    ready,
    refresh,
    async signup(input) {
      const payload = await send("/api/auth/signup", input);
      const next = payload.user;
      if (!next) throw new Error("The account could not be created.");
      setUser(next);
      return { ...next, verificationEmailSent: payload.verificationEmailSent, message: payload.message };
    },
    async login(input) {
      const payload = await send("/api/auth/login", input);
      const next = payload.user;
      if (!next) throw new Error("That email and password do not match an account.");
      setUser(next);
      return next;
    },
    async logout() {
      await send("/api/auth/logout", {});
      setUser(null);
    },
    async unlock() {
      const payload = await send("/api/payments/paynow/initiate", {});
      if (payload.alreadyUnlocked) {
        const refreshed = await refresh();
        if (refreshed?.unlocked) return refreshed;
      }
      if (payload.redirectUrl) {
        if (payload.reference) sessionStorage.setItem("cvgp_payment_reference", payload.reference);
        window.location.href = payload.redirectUrl;
        return user ?? { id: "", email: "", name: "", unlocked: false };
      }
      throw new Error(payload.error || "PayNow 49 AED checkout is ready for activation. Contact support@cvgulfpro.com for assistance.");
    },
  };

  return <AuthContext.Provider value={api}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("Auth is unavailable.");
  return value;
}
