import type { ActivityFeedItemDTO, PageCategory, PageCategoryDTO, PageSummaryDTO } from "@shared/types";

/** Key used for edits that don't belong to any existing category. */
export const UNCATEGORIZED_KEY = "";

/**
 * The category an edited page is filed under: its own, or — since subpages
 * usually carry none — the nearest ancestor's.
 */
export function resolvePageCategory(page: PageSummaryDTO, pagesById: Map<string, PageSummaryDTO>): PageCategory | null {
  const visited = new Set<string>();
  let current: PageSummaryDTO | undefined = page;
  while (current && !visited.has(current.id)) {
    if (current.category) return current.category;
    visited.add(current.id);
    current = current.parentId ? pagesById.get(current.parentId) : undefined;
  }
  return null;
}

/** Unacked edits per category, counting exactly the rows the bottom activity bar shows. */
export function countActivityByCategory(
  items: ActivityFeedItemDTO[],
  pages: PageSummaryDTO[],
  categories: PageCategoryDTO[],
): Map<string, number> {
  const pagesById = new Map(pages.map((page) => [page.id, page]));
  const known = new Set(categories.map((category) => category.key));
  const counts = new Map<string, number>();
  for (const item of items) {
    const page = item.pageId ? pagesById.get(item.pageId) : undefined;
    if (!page || page.isDeleted) continue;
    const category = resolvePageCategory(page, pagesById);
    const key = category && known.has(category) ? category : UNCATEGORIZED_KEY;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}
