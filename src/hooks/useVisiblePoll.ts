import { useEffect } from "react";

export function useVisiblePoll(refresh: () => Promise<void>) {
  useEffect(() => {
    let stopped = false;
    let busy = false;
    let delay = 20000;
    let timer: number;
    async function poll() {
      window.clearTimeout(timer);
      if (stopped || busy || document.hidden) return;
      busy = true;
      try {
        await refresh();
        delay = 20000;
      } catch {
        delay = Math.min(delay * 2, 180000);
      } finally {
        busy = false;
        if (!stopped && !document.hidden) timer = window.setTimeout(poll, delay);
      }
    }
    document.addEventListener("visibilitychange", poll);
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", poll);
    };
  }, [refresh]);
}
