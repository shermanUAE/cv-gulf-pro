import { useEffect, useRef } from "react";
import { loadTurnstileConfig, setTurnstileToken, turnstileRequired, turnstileSiteKey } from "../lib/turnstile";

declare global {
  interface Window {
    turnstile?: {
      render: (element: HTMLElement, options: { sitekey: string; callback: (token: string) => void }) => string;
    };
  }
}

export function TurnstileField() {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    void loadTurnstileConfig().then(() => {
      if (cancelled || !turnstileRequired() || !turnstileSiteKey() || !ref.current) return;
      const render = () => {
        if (!ref.current || !window.turnstile) return;
        window.turnstile.render(ref.current, {
          sitekey: turnstileSiteKey(),
          callback: (token) => setTurnstileToken(token),
        });
      };
      if (window.turnstile) {
        render();
        return;
      }
      const script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.onload = render;
      document.head.appendChild(script);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return <div ref={ref} className="mt-4" />;
}
