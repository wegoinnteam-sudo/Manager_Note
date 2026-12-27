import type { CategoryShortcut, PageCategoryDTO } from "@shared/types";
import { CANCELLATION_PATH } from "@/features/cancellations/cancellationUtils";

export const SHORTCUT_TARGETS: Record<CategoryShortcut, { icon: string; label: string; path: string }> = {
  handover: { icon: "📋", label: "인수인계", path: "/handover" },
  project: { icon: "📁", label: "프로젝트", path: "/project" },
  cancellations: { icon: "🧾", label: "취소확인", path: encodeURI(CANCELLATION_PATH) },
};

// Where a shortcut sits until someone drags it: above the pages, whose order
// keys start around 0. Fixed values, so moving one entry never shifts another.
const DEFAULT_ORDER: Record<CategoryShortcut, number> = { handover: -1003, project: -1002, cancellations: -1001 };

export type CategoryEntry<T> =
  | { id: string; orderKey: number; shortcut: CategoryShortcut; page?: undefined }
  | { id: string; orderKey: number; page: T; shortcut?: undefined };

export const shortcutEntryId = (categoryKey: string, shortcut: CategoryShortcut) => `shortcut:${categoryKey}:${shortcut}`;

/** A category's pages and shortcuts as one list, in the order they're shown. */
export function mergeCategoryEntries<T>(
  category: PageCategoryDTO | undefined,
  pages: T[],
  toPage: (item: T) => { id: string; orderKey: number },
): CategoryEntry<T>[] {
  const entries: CategoryEntry<T>[] = pages.map((item) => ({ id: toPage(item).id, orderKey: toPage(item).orderKey, page: item }));
  for (const shortcut of category?.shortcuts ?? []) {
    entries.push({
      id: shortcutEntryId(category!.key, shortcut),
      orderKey: category!.shortcutOrder[shortcut] ?? DEFAULT_ORDER[shortcut],
      shortcut,
    });
  }
  return entries.sort((a, b) => a.orderKey - b.orderKey);
}

/** Order key that puts an entry right before `beforeId`, or last when that's null/absent. */
export function orderKeyBefore(entries: { id: string; orderKey: number }[], beforeId: string | null): number {
  const found = beforeId === null ? -1 : entries.findIndex((entry) => entry.id === beforeId);
  const index = found === -1 ? entries.length : found;
  const prev = entries[index - 1];
  const next = entries[index];
  if (prev && next) return (prev.orderKey + next.orderKey) / 2;
  return prev ? prev.orderKey + 1 : next ? next.orderKey - 1 : 0;
}
