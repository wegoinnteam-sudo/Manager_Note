import { useEffect, type RefObject } from "react";

type SaveRef = RefObject<(() => Promise<boolean>) | null>;

export function useSaveShortcut(page: SaveRef, peek: SaveRef, peekOpen: boolean) {
  useEffect(() => {
    function save(event: KeyboardEvent) {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey ||
          (event.key.toLowerCase() !== "s" && event.code !== "KeyS")) return;
      event.preventDefault();
      if (event.repeat || event.isComposing) return;

      // Only explicitly marked actions can run. Search, AI and comment forms
      // must never submit just because they happen to be on the page.
      const target = event.target instanceof Element ? event.target : document.activeElement;
      if (target instanceof HTMLElement && target.hasAttribute("data-save-on-blur")) {
        target.blur();
        return;
      }
      const panel = document.querySelector(".wdb-peek-panel");
      const root = peekOpen ? panel : document;
      if (!root) return;
      const scope = target?.closest("form, tr, [data-save-scope]");
      const focused = scope && root.contains(scope)
        ? scope.querySelector<HTMLButtonElement>("button[data-save-shortcut]") : null;
      if (!focused && target && root.contains(target) &&
          (target.closest("form") || target.matches("input, textarea, [contenteditable=true]"))) {
        // An unrelated field (such as search) must not register a draft.
        if (!target.closest(".page-view")) return;
      }
      const actions = root.querySelectorAll<HTMLButtonElement>('button[data-save-shortcut="save"]');
      const action = focused ?? (actions.length === 1 ? actions[0] : null);
      if (action) {
        if (!action.matches(":disabled")) action.click();
        return;
      }
      if (!actions.length) void (peekOpen ? peek : page).current?.();
    }
    window.addEventListener("keydown", save, true);
    return () => window.removeEventListener("keydown", save, true);
  }, [page, peek, peekOpen]);
}
