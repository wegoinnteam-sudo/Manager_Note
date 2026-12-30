import { useVisiblePoll } from "./useVisiblePoll";
import { useCallback, useRef, useState } from "react";
import type { HandoverNoticeDTO } from "@shared/types";
import { api } from "@/lib/api";

// Polled (not just fetched once) so the "새로운 인수인계" badge in the sidebar
// stays live across devices/tabs on this shared reception board, mirroring
// useActivityFeed's polling for the same reason.


export function useHandoverNotices() {
  const [notices, setNotices] = useState<HandoverNoticeDTO[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const version = useRef<string>();
  const generation = useRef(0);
  const poll = useCallback(async () => {
    const request = ++generation.current;
    try {
      const result = await api.listHandoverNotices(version.current);
      if (request !== generation.current) return;
      if (result) {
        version.current = result.version;
        setNotices(result.notices);
        setLoaded(true);
      }
      setError(null);
    } catch (err) {
      if (request === generation.current) setError("인수인계 목록을 불러오지 못했습니다.");
      throw err;
    }
  }, []);
  const refresh = useCallback(() => poll().catch(() => undefined), [poll]);
  useVisiblePoll(poll);
  return { notices, loaded, error, refresh };
}
