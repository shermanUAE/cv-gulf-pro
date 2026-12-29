import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { TERMS_VERSION } from "../lib/plan-config";
import { useAuth } from "../lib/session";

export function TermsBanner() {
  const auth = useAuth();
  const [needsConsent, setNeedsConsent] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!auth.user) {
      setNeedsConsent(false);
      return;
    }
    const localKey = `cvgp_terms_accepted_${auth.user.id}`;
    if (typeof window !== "undefined" && window.localStorage.getItem(localKey) === TERMS_VERSION) {
      setNeedsConsent(false);
      return;
    }
    let active = true;
    fetch("/api/usage/me", { credentials: "same-origin" })
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!active || !data) return;
        if (data.termsVersionAccepted && data.termsVersionAccepted !== TERMS_VERSION) {
          setNeedsConsent(true);
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [auth.user]);

  if (!needsConsent || !auth.user) return null;

  async function accept() {
    setSaving(true);
    try {
      await fetch("/api/usage/terms-accept", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ termsVersion: TERMS_VERSION }),
      });
      if (typeof window !== "undefined" && auth.user) {
        window.localStorage.setItem(`cvgp_terms_accepted_${auth.user.id}`, TERMS_VERSION);
      }
      setNeedsConsent(false);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="border-b border-gold-600/30 bg-navy-950 px-4 py-2.5 text-xs text-sand-50 no-print">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-3">
        <p className="text-sand-50/90">
          We updated our <Link to="/terms" className="font-semibold text-gold-600 underline">Terms &amp; Fair-Use Policy</Link> ({TERMS_VERSION}). Your existing access continues uninterrupted.
        </p>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={accept}
            className="rounded-lg bg-gold-600 px-3 py-1 font-semibold text-navy-950 hover:bg-gold-600/90 disabled:opacity-50"
          >
            {saving ? "Saving..." : "Accept updated terms"}
          </button>
          <button type="button" onClick={() => setNeedsConsent(false)} className="text-sand-50/60 hover:text-sand-50">
            Later
          </button>
        </div>
      </div>
    </div>
  );
}
