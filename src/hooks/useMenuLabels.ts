import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { DEFAULT_MENU_LABELS, type MenuKey } from "@shared/types";
import { api } from "@/lib/api";

interface MenuLabels {
  labels: Record<MenuKey, string>;
  /** Saves for the whole team; null goes back to the built-in name. */
  rename: (key: MenuKey, label: string | null) => Promise<void>;
}

/** Names of the fixed menus, shared by the sidebar and the shortcuts pointing at them. */
export const MenuLabelsContext = createContext<MenuLabels>({ labels: DEFAULT_MENU_LABELS, rename: async () => {} });

export const useMenuLabels = () => useContext(MenuLabelsContext);

export function useMenuLabelsState(): MenuLabels {
  const [custom, setCustom] = useState<Partial<Record<MenuKey, string>>>({});

  const refresh = useCallback(async () => {
    setCustom((await api.listMenuLabels()).labels);
  }, []);

  useEffect(() => {
    // The built-in names are a fine fallback if this fails.
    refresh().catch(() => {});
  }, [refresh]);

  const rename = useCallback(
    async (key: MenuKey, label: string | null) => {
      await api.setMenuLabel(key, label);
      await refresh();
    },
    [refresh],
  );

  return useMemo(() => ({ labels: { ...DEFAULT_MENU_LABELS, ...custom }, rename }), [custom, rename]);
}
