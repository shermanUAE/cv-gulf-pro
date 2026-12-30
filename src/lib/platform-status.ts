import { useEffect, useState } from "react";

export type PlatformStatus = {
  whatsappConfigured: boolean;
};

export function usePlatformStatus(): PlatformStatus {
  const [status, setStatus] = useState<PlatformStatus>({ whatsappConfigured: false });
  useEffect(() => {
    let active = true;
    fetch("/api/health")
      .then((response) => (response.ok ? response.json() : null))
      .then((data) => {
        if (!active || !data || typeof data !== "object") return;
        setStatus({ whatsappConfigured: Boolean((data as { whatsappConfigured?: boolean }).whatsappConfigured) });
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);
  return status;
}
