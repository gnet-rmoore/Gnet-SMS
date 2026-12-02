import React from "react";
import OfflinePage from "../pages/errors/OfflinePage";
import { probeAppReachability } from "../lib/connectivity";

type Props = {
  children: React.ReactNode;
};

/**
 * Show the offline page only after a same-origin reachability probe fails.
 * Browser network events trigger fresh probes but never determine the state.
 */
export function OfflineGate({ children }: Props) {
  const [unreachable, setUnreachable] = React.useState(false);
  const probeRef = React.useRef<() => Promise<void>>(async () => {});

  React.useEffect(() => {
    let active = true;
    let latestProbe = 0;

    const probe = async () => {
      const currentProbe = ++latestProbe;
      const reachable = await probeAppReachability();
      if (active && currentProbe === latestProbe) {
        setUnreachable(!reachable);
      }
    };
    probeRef.current = probe;

    const onNetworkHint = () => {
      void probe();
    };

    void probe();

    window.addEventListener("online", onNetworkHint);
    window.addEventListener("offline", onNetworkHint);
    return () => {
      active = false;
      window.removeEventListener("online", onNetworkHint);
      window.removeEventListener("offline", onNetworkHint);
    };
  }, []);

  React.useEffect(() => {
    if (!unreachable) return;
    const interval = window.setInterval(() => {
      void probeRef.current();
    }, 10000);
    return () => window.clearInterval(interval);
  }, [unreachable]);

  if (unreachable) {
    return (
      <OfflinePage
        onRetry={() => void probeRef.current()}
      />
    );
  }

  return <>{children}</>;
}
