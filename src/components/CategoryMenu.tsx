import { useEffect } from "react";
import { CATEGORY_SHORTCUTS, type CategoryShortcut, type PageCategoryDTO } from "@shared/types";
import { useMenuLabels } from "@/hooks/useMenuLabels";
import { api } from "@/lib/api";
import { SHORTCUT_TARGETS } from "@/lib/categoryShortcuts";

export interface CategoryMenuState {
  /** Null for the "카테고리 없음" column, which can't hold shortcuts. */
  category: PageCategoryDTO | null;
  label: string;
  x: number;
  y: number;
}

/** Right-click menu of a category: jump to another screen, or pin it to the category. */
export function CategoryMenu({
  menu,
  canEdit,
  onNavigate,
  onCategoriesChanged,
  onRename,
  onClose,
}: {
  menu: CategoryMenuState;
  canEdit: boolean;
  onNavigate: (path: string) => void;
  onCategoriesChanged: () => Promise<void> | void;
  /** Offered only where the name can be edited in place (the sidebar). */
  onRename?: (category: PageCategoryDTO) => void;
  onClose: () => void;
}) {
  const { labels: menuLabels } = useMenuLabels();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("click", onClose);
    window.addEventListener("blur", onClose);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", onClose);
      window.removeEventListener("blur", onClose);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [onClose]);

  const { category } = menu;
  const toggle = async (shortcut: CategoryShortcut) => {
    if (!category) return;
    onClose();
    const next = category.shortcuts.includes(shortcut)
      ? category.shortcuts.filter((item) => item !== shortcut)
      : [...category.shortcuts, shortcut];
    try {
      await api.setPageCategoryShortcuts(category.key, next, category.shortcutOrder);
      await onCategoriesChanged();
    } catch {
      window.alert("바로가기를 저장하지 못했습니다. 다시 시도해 주세요.");
    }
  };

  return (
    <div
      className="sidebar-context-menu"
      role="menu"
      aria-label={`${menu.label} 메뉴`}
      style={{ left: Math.max(8, Math.min(menu.x, window.innerWidth - 260)), top: Math.max(8, Math.min(menu.y, window.innerHeight - 310)) }}
      onClick={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
    >
      <div className="sidebar-context-menu__title">{menu.label}</div>
      {CATEGORY_SHORTCUTS.map((shortcut) => (
        <button
          key={shortcut}
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onNavigate(SHORTCUT_TARGETS[shortcut].path);
          }}
        >
          {SHORTCUT_TARGETS[shortcut].icon} {menuLabels[shortcut]} 바로 가기
        </button>
      ))}
      {canEdit && category && (
        <>
          <div className="sidebar-context-menu__separator" />
          {CATEGORY_SHORTCUTS.map((shortcut) => (
            <button key={shortcut} type="button" role="menuitem" onClick={() => void toggle(shortcut)}>
              {category.shortcuts.includes(shortcut)
                ? `✕ ${menuLabels[shortcut]} 빼기`
                : `+ ${menuLabels[shortcut]} 추가`}
            </button>
          ))}
          {onRename && (
            <>
              <div className="sidebar-context-menu__separator" />
              <button type="button" role="menuitem" onClick={() => { onClose(); onRename(category); }}>
                ✎ 이름 바꾸기 (F2)
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
