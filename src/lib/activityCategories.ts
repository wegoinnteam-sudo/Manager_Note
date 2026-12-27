import type { ActivityFeedItemDTO, PageCategory, PageCategoryDTO, PageSummaryDTO } from "@shared/types";

/** Key used for edits that don't belong to any existing category. */
export const UNCATEGORIZED_KEY = "";

/** The page followed by its ancestors, up to the root it's nested under in the sidebar. */
function pageLineage(page: PageSummaryDTO, pagesById: Map<string, PageSummaryDTO>): PageSummaryDTO[] {
  const lineage: PageSummaryDTO[] = [];
  const visited = new Set<string>();
  let current: PageSummaryDTO | undefined = page;
  while (current && !visited.has(current.id)) {
    lineage.push(current);
    visited.add(current.id);
    current = current.parentId ? pagesById.get(current.parentId) : undefined;
  }
  return lineage;
}

/**
 * The category an edited page is labelled with: its own, or — since subpages
 * usually carry none — the nearest ancestor's.
 */
export function resolvePageCategory(page: PageSummaryDTO, pagesById: Map<string, PageSummaryDTO>): PageCategory | null {
  return pageLineage(page, pagesById).find((candidate) => candidate.category)?.category ?? null;
}

export interface PendingEdits {
  /** Unacked edits per category, keyed by where the page sits in the sidebar tree / board. */
  byCategory: Map<string, number>;
  /** Pages with an unacked edit of their own. */
  pageIds: Set<string>;
  /** The same pages plus every ancestor, for rows whose subpages aren't visible. */
  pageIdsWithAncestors: Set<string>;
}

/** What still needs checking, counting exactly the rows the bottom activity bar shows. */
export function collectPendingEdits(
  items: ActivityFeedItemDTO[],
  pages: PageSummaryDTO[],
  categories: PageCategoryDTO[],
): PendingEdits {
  const pagesById = new Map(pages.filter((page) => !page.isDeleted).map((page) => [page.id, page]));
  const known = new Set(categories.map((category) => category.key));
  const pending: PendingEdits = { byCategory: new Map(), pageIds: new Set(), pageIdsWithAncestors: new Set() };
  for (const item of items) {
    const page = item.pageId ? pagesById.get(item.pageId) : undefined;
    if (!page) continue;
    const lineage = pageLineage(page, pagesById);
    // The root decides which category the page is found under, even when a
    // nested schedule carries a different category of its own.
    const category = lineage[lineage.length - 1].category;
    const key = category && known.has(category) ? category : UNCATEGORIZED_KEY;
    pending.byCategory.set(key, (pending.byCategory.get(key) ?? 0) + 1);
    pending.pageIds.add(page.id);
    lineage.forEach((ancestor) => pending.pageIdsWithAncestors.add(ancestor.id));
  }
  return pending;
}
