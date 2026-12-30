import type { PageBlock, PageSummaryDTO } from "@shared/types";
import { api } from "@/lib/api";

type Link = Extract<PageBlock, { type: "page_link" }>;

export function canNest(source: Link, target: Link, currentId: string, pages: PageSummaryDTO[]) {
  if (target.pageId === currentId || source.pageId === currentId) return false;
  const seen = new Set([source.pageId]);
  let id: string | null = target.pageId;
  while (id) {
    if (seen.has(id)) return false;
    seen.add(id);
    const page = pages.find((p) => p.id === id);
    if (page?.isDeleted) return false;
    id = page?.parentId ?? null;
  }
  return true;
}

// Save the destination first. A failed request must never discard the source link.
export async function nestPageLink(source: Link, target: Link, currentId: string, guestName?: string) {
  const [child, destination] = await Promise.all([api.getPage(source.pageId), api.getPage(target.pageId)]);
  const blocks = destination.contentJson.blocks;
  if (!blocks.some((b) => b.type === "page_link" && b.pageId === child.id)) {
    await api.updatePageContent(destination.id, destination.contentVersion, {
      blocks: [...blocks, { type: "page_link", pageId: child.id, id: crypto.randomUUID() }],
    }, guestName);
  }
  // An existing-page shortcut doesn't own the referenced page's hierarchy.
  if (child.parentId === currentId) {
    await api.updatePageMeta(child.id, { expectedVersion: child.version, parentId: destination.id });
  }
}
