import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { DEFAULT_FEATURE_FLAGS, type FeatureFlags } from "./plan-config";

const FeatureFlagsContext = createContext<FeatureFlags>(DEFAULT_FEATURE_FLAGS);

function readEnvFlag(name: string): boolean {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  const raw = env?.[name];
  return raw === "true" || raw === "1";
}

function initialFlags(): FeatureFlags {
  return {
    overstayGuide: readEnvFlag("VITE_FF_OVERSTAY_GUIDE"),
    platinumWaitlist: readEnvFlag("VITE_FF_PLATINUM_WAITLIST"),
    usageLimits: readEnvFlag("VITE_FF_USAGE_LIMITS"),
    botProtection: readEnvFlag("VITE_FF_BOT_PROTECTION"),
  };
}

export function FeatureFlagsProvider({ children }: { children: ReactNode }) {
  const [flags, setFlags] = useState<FeatureFlags>(initialFlags);

  useEffect(() => {
    let active = true;
    fetch("/api/flags", { credentials: "same-origin" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!active || !data || typeof data !== "object") return;
        setFlags({
          overstayGuide: Boolean((data as Partial<FeatureFlags>).overstayGuide),
          platinumWaitlist: Boolean((data as Partial<FeatureFlags>).platinumWaitlist),
          usageLimits: Boolean((data as Partial<FeatureFlags>).usageLimits),
          botProtection: Boolean((data as Partial<FeatureFlags>).botProtection),
        });
      })
      .catch(() => {
        // Keep safe OFF defaults if endpoint unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  return <FeatureFlagsContext.Provider value={flags}>{children}</FeatureFlagsContext.Provider>;
}

export function useFeatureFlags(): FeatureFlags {
  return useContext(FeatureFlagsContext);
}
