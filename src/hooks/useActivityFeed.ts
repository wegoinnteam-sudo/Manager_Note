import { useVisiblePoll } from "./useVisiblePoll";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ActivityFeedItemDTO } from "@shared/types";
import { api } from "@/lib/api";



/**
 * Feeds the "Wegoinn DB" bottom activity bar. Most visitors share one
 * "공용 편집자" login (see worker/middleware/session.ts), so `guestName` — the
 * display name typed locally in useGuestIdentity — is what actually
 * distinguishes "my own edit" from a teammate's, both for excluding your own
 * activity and for who "V" acks it for.
 *
 * The list of unacked entries is shared team-wide (server-side), but
 * dismissing one ("V") is per-guest — `dismissedRef` hides it locally the
 * instant it's clicked so a poll landing mid-request can't briefly
 * resurrect it, independent of whether the server ack has actually landed.
 */
export function useActivityFeed(guestName: string) {
  const [items, setItems] = useState<ActivityFeedItemDTO[]>([]);
  const dismissedRef = useRef<Set<string>>(new Set());

  const version = useRef<string>();
  const generation = useRef(0);
  useEffect(() => {
    version.current = undefined;
    generation.current++;
    dismissedRef.current.clear();
    setItems([]);
  }, [guestName]);

  const refresh = useCallback(async () => {
    if (!guestName) return;
    const request = ++generation.current;
    const result = version.current
      ? await api.listActivityFeed(guestName, false, version.current)
      : await api.listActivityFeed(guestName);
    if (!result || request !== generation.current) return;
    version.current = result.version;
    setItems(result.items.filter((row) => !row.acked && !dismissedRef.current.has(row.id)));
  }, [guestName]);

  useVisiblePoll(refresh);

  const ack = useCallback(async (id: string) => {
    dismissedRef.current.add(id);
    setItems((current) => current.filter((item) => item.id !== id));
    try {
      await api.ackActivity(id, guestName);
    } catch {
      dismissedRef.current.delete(id);
      version.current = undefined;
      await refresh().catch(() => undefined);
    }
  }, [guestName, refresh]);

  const ackAll = useCallback(async () => {
    const ids = items.map((item) => item.id);
    if (ids.length === 0) return;
    ids.forEach((id) => dismissedRef.current.add(id));
    setItems([]);
    try {
      await api.ackAllActivity(guestName, ids[0]);
    } catch {
      ids.forEach((id) => dismissedRef.current.delete(id));
      version.current = undefined;
      await refresh().catch(() => undefined);
    }
  }, [items, guestName, refresh]);

  return { items, ack, ackAll };
}

/**
 * The page list is only fetched on load and after this browser's own edits,
 * so a page a teammate just added (or renamed/moved) is unknown here until
 * it's refetched — and the activity bar can't show an entry for a page it
 * doesn't know. Refetch whenever the feed brings in an entry not seen yet.
 */
export function useRefreshPagesOnActivity(items: ActivityFeedItemDTO[], refreshPages: () => Promise<void>) {
  const seenRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const fresh = items.map((item) => item.id).filter((id) => !seenRef.current.has(id));
    if (fresh.length === 0) return;
    fresh.forEach((id) => seenRef.current.add(id));
    refreshPages().catch(() => {
      // Forget them so the next poll tries again.
      fresh.forEach((id) => seenRef.current.delete(id));
    });
  }, [items, refreshPages]);
}
