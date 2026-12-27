import { useCallback, useEffect, useMemo, useState, type DragEvent, type ReactNode } from "react";
import type { ActivityFeedItemDTO, PageCategory, PageCategoryDTO, PageSummaryDTO, TeamMemberDTO, UserDTO } from "@shared/types";
import {
  DEFAULT_TAG_COLOR,
  TAG_COLORS,
  UNCATEGORIZED_COLOR,
  UNCATEGORIZED_LABEL,
} from "@shared/types";
import { useMenuLabels } from "@/hooks/useMenuLabels";
import { api } from "@/lib/api";
import { memberName } from "@/hooks/useTeamMembers";
import type { useActivityFeed } from "@/hooks/useActivityFeed";
import { CategoryMenu, type CategoryMenuState } from "@/components/CategoryMenu";
import { SHORTCUT_TARGETS, mergeCategoryEntries, orderKeyBefore } from "@/lib/categoryShortcuts";
import { EditCountBadge, EditDot } from "@/components/EditCountBadge";
import { UNCATEGORIZED_KEY, resolvePageCategory, type PendingEdits } from "@/lib/activityCategories";
import { STATUS_LABELS } from "@/features/status/Status";
import { WegoinnAiPanel } from "@/features/ai/WegoinnAiPanel";
import { canManageSchedule, todayKey } from "@/features/pages/DatabaseView";
import { ScheduleModal, type ScheduleFormValues } from "@/features/pages/ScheduleModal";

type ViewMode = "board" | "list";
type CategoryFilter = PageCategory | "all" | "none";
type SortField = "title" | "category" | "date" | "updatedAt";

function readQueryParams() {
  const params = new URLSearchParams(window.location.search);
  return {
    view: (params.get("view") === "list" ? "list" : "board") as ViewMode,
    q: params.get("q") ?? "",
    category: (params.get("category") as CategoryFilter | null) ?? "all",
    tag: params.get("tag") ?? "",
  };
}

function formatKoreanDate(date: string | null): string | null {
  if (!date) return null;
  const d = new Date(`${date}T00:00:00+09:00`);
  if (Number.isNaN(d.getTime())) return date;
  return new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "long", day: "numeric" }).format(d);
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  if (!query.trim()) return <>{text}</>;
  const idx = text.toLowerCase().indexOf(query.trim().toLowerCase());
  if (idx === -1) return <>{text}</>;
  return (
    <>
      {text.slice(0, idx)}
      <mark className="wdb-highlight">{text.slice(idx, idx + query.trim().length)}</mark>
      {text.slice(idx + query.trim().length)}
    </>
  );
}

function TagChips({ tags }: { tags: string[] }) {
  if (tags.length === 0) return null;
  return (
    <div className="wdb-tags">
      {tags.map((tag) => {
        const color = TAG_COLORS[tag] ?? DEFAULT_TAG_COLOR;
        return (
          <span key={tag} className="wdb-tag" style={{ color, background: `${color}1f`, borderColor: `${color}55` }}>
            {tag}
          </span>
        );
      })}
    </div>
  );
}

function CategoryBadge({ category, categories }: { category: PageCategory | null; categories: PageCategoryDTO[] }) {
  const definition = categories.find((item) => item.key === category);
  const label = definition?.label ?? (category || UNCATEGORIZED_LABEL);
  const color = definition?.color ?? UNCATEGORIZED_COLOR;
  return (
    <span className="wdb-category-badge" style={{ color, background: `${color}1f` }}>
      {label}
    </span>
  );
}

export function WegoinnBoard({
  pages,
  members,
  user,
  canEdit,
  categories,
  onCategoriesChanged,
  onOpenPage,
  onPeekPage,
  onPagesChanged,
  onNavigate,
  guestName,
  activityFeed,
  pendingEdits,
}: {
  pages: PageSummaryDTO[];
  members: TeamMemberDTO[];
  user: UserDTO;
  canEdit: boolean;
  categories: PageCategoryDTO[];
  onCategoriesChanged: () => Promise<void> | void;
  onOpenPage: (id: string) => void;
  onPeekPage: (id: string) => void;
  onPagesChanged: () => Promise<void> | void;
  onNavigate: (path: string) => void;
  guestName: string;
  activityFeed: ReturnType<typeof useActivityFeed>;
  pendingEdits: PendingEdits;
}) {
  const initial = useMemo(readQueryParams, []);
  const { labels: menuLabels } = useMenuLabels();
  const [view, setView] = useState<ViewMode>(initial.view);
  const [query, setQuery] = useState(initial.q);
  const [categoryFilter, setCategoryFilter] = useState<CategoryFilter>(initial.category);
  const [tagFilter, setTagFilter] = useState(initial.tag);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dropBeforeId, setDropBeforeId] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [sort, setSort] = useState<{ field: SortField; dir: "asc" | "desc" }>({ field: "title", dir: "asc" });
  const [addingCategory, setAddingCategory] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState("");
  const [newCategoryColor, setNewCategoryColor] = useState("#2563eb");
  const [categoryBusy, setCategoryBusy] = useState(false);
  const [draggedCategoryKey, setDraggedCategoryKey] = useState<string | null>(null);
  const [dragOverCategoryKey, setDragOverCategoryKey] = useState<string | null>(null);
  const [aiOpen, setAiOpen] = useState(false);
  const [categoryMenu, setCategoryMenu] = useState<CategoryMenuState | null>(null);
  const closeCategoryMenu = useCallback(() => setCategoryMenu(null), []);
  const { items: activityItems, ack: ackActivityItem, ackAll: ackAllActivity } = activityFeed;
  // Activity feed rows for a calendar schedule open the same edit board as
  // clicking that schedule on the calendar itself, instead of peeking the
  // full page — schedules are pages that carry an endDate (only ScheduleModal
  // ever sets it), so this check needs no extra parent/block lookup.
  const [activitySchedule, setActivitySchedule] = useState<PageSummaryDTO | null>(null);
  const [activityScheduleReadOnly, setActivityScheduleReadOnly] = useState(false);
  // Which fields the clicked activity row actually changed (from its
  // "page.updated" metadata) — highlighted in the modal so it's obvious what
  // was edited, without having to diff it yourself. Cleared once the row is
  // acked (✓), since re-opening an acked schedule has nothing left to flag.
  const [activityScheduleFields, setActivityScheduleFields] = useState<Set<string>>(new Set());
  const [activityScheduleItemId, setActivityScheduleItemId] = useState<string | null>(null);

  const openActivitySchedule = (page: PageSummaryDTO, item: ActivityFeedItemDTO, history = false) => {
    setActivitySchedule(page);
    setActivityScheduleReadOnly(!canEdit || !canManageSchedule(page, user));
    const fields = item.action === "page.updated" && Array.isArray(item.metadata.fields) ? (item.metadata.fields as string[]) : [];
    setActivityScheduleFields(new Set(fields));
    setActivityScheduleItemId(history ? null : item.id);
  };

  const closeActivitySchedule = () => {
    setActivitySchedule(null);
    setActivityScheduleReadOnly(false);
    setActivityScheduleFields(new Set());
    setActivityScheduleItemId(null);
  };

  const ackActivitySchedule = () => {
    if (activityScheduleItemId) ackActivityItem(activityScheduleItemId);
    closeActivitySchedule();
  };

  const updateActivitySchedule = async (page: PageSummaryDTO, values: ScheduleFormValues) => {
    await api.updatePageMeta(page.id, {
      expectedVersion: page.version,
      title: values.title.trim() || "제목 없음",
      description: values.description || null,
      category: values.category,
      dueDate: values.startDate,
      endDate: values.endDate,
      startTime: values.allDay ? null : values.startTime || null,
      endTime: values.allDay ? null : values.endTime || null,
      allDay: values.allDay,
    });
    await onPagesChanged();
  };

  useEffect(() => {
    const params = new URLSearchParams();
    if (view !== "board") params.set("view", view);
    if (query) params.set("q", query);
    if (categoryFilter !== "all") params.set("category", categoryFilter);
    if (tagFilter) params.set("tag", tagFilter);
    const qs = params.toString();
    window.history.replaceState({}, "", qs ? `/db?${qs}` : "/db");
  }, [view, query, categoryFilter, tagFilter]);

  const roots = useMemo(() => pages.filter((p) => !p.isDeleted && !p.parentId), [pages]);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    roots.forEach((p) => p.tags.forEach((t) => set.add(t)));
    return [...set].sort();
  }, [roots]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return roots.filter((p) => {
      if (categoryFilter === "none" && p.category) return false;
      if (categoryFilter !== "all" && categoryFilter !== "none" && p.category !== categoryFilter) return false;
      if (tagFilter && !p.tags.includes(tagFilter)) return false;
      if (q && !p.title.toLowerCase().includes(q) && !(p.description ?? "").toLowerCase().includes(q)) return false;
      return true;
    });
  }, [roots, categoryFilter, tagFilter, query]);

  const columns = useMemo(() => {
    const cols: { key: PageCategory | null; label: string; color: string; items: PageSummaryDTO[] }[] = categories.map((category) => ({
      key: category.key,
      label: category.label,
      color: category.color,
      items: filtered.filter((p) => p.category === category.key).sort((a, b) => a.orderKey - b.orderKey),
    }));
    cols.push({
      key: null,
      label: UNCATEGORIZED_LABEL,
      color: UNCATEGORIZED_COLOR,
      items: filtered.filter((p) => !p.category).sort((a, b) => a.orderKey - b.orderKey),
    });
    return cols.map((col) => ({
      ...col,
      entries: mergeCategoryEntries(categories.find((category) => category.key === col.key), col.items, (page) => page),
    }));
  }, [categories, filtered]);

  const sortedList = useMemo(() => {
    const dir = sort.dir === "asc" ? 1 : -1;
    const value = (p: PageSummaryDTO): string => {
      switch (sort.field) {
        case "title":
          return p.title;
        case "category":
          return categories.find((category) => category.key === p.category)?.label ?? p.category ?? UNCATEGORIZED_LABEL;
        case "date":
          return p.dueDate ?? "";
        case "updatedAt":
          return p.updatedAt;
        default:
          return "";
      }
    };
    return [...filtered].sort((a, b) => {
      const va = value(a);
      const vb = value(b);
      return va < vb ? -dir : va > vb ? dir : 0;
    });
  }, [categories, filtered, sort]);

  const createCategory = async () => {
    const label = newCategoryName.trim();
    if (!label || categoryBusy) return;
    setCategoryBusy(true);
    try {
      const created = await api.createPageCategory(label, newCategoryColor);
      await onCategoriesChanged();
      setCategoryFilter(created.key);
      setNewCategoryName("");
      setAddingCategory(false);
    } finally {
      setCategoryBusy(false);
    }
  };

  const deleteCategory = async (key: string) => {
    const target = categories.find((c) => c.key === key);
    if (!target) return;
    if (!window.confirm(`"${target.label}" 카테고리를 삭제할까요? 이 카테고리의 자료는 카테고리 없음으로 이동합니다.`)) return;
    await api.deletePageCategory(key);
    if (categoryFilter === key) setCategoryFilter("all");
    await onCategoriesChanged();
    await onPagesChanged();
  };

  const reorderCategories = async (draggedKey: string, targetKey: string) => {
    if (draggedKey === targetKey) return;
    const order = categories.map((c) => c.key);
    const from = order.indexOf(draggedKey);
    const to = order.indexOf(targetKey);
    if (from === -1 || to === -1) return;
    order.splice(from, 1);
    order.splice(to, 0, draggedKey);
    await api.reorderPageCategories(order);
    await onCategoriesChanged();
  };

  const createInCategory = async (category: PageCategory | null) => {
    const page = await api.createPage({ parentId: null, category, authorName: guestName });
    await onPagesChanged();
    onOpenPage(page.id);
  };

  // `entryId` is a page id or a shortcut's entry id; both share one ordering.
  const moveEntry = async (entryId: string, target: PageCategory | null, beforeId: string | null) => {
    const source = columns.find((column) => column.entries.some((entry) => entry.id === entryId));
    const entry = source?.entries.find((candidate) => candidate.id === entryId);
    const destination = columns.find((column) => column.key === target);
    if (!source || !entry || !destination || beforeId === entryId) return;
    const orderKey = orderKeyBefore(destination.entries.filter((candidate) => candidate.id !== entryId), beforeId);

    if (entry.page) {
      // Only send the category when it changes: a plain reorder must not
      // notify teammates as an edit.
      await api.updatePageMeta(entry.page.id, {
        expectedVersion: entry.page.version,
        orderKey,
        ...(source.key !== target ? { category: target } : {}),
      });
      await onPagesChanged();
      return;
    }

    const { shortcut } = entry;
    const from = categories.find((category) => category.key === source.key);
    const to = categories.find((category) => category.key === target);
    if (!from || !to) return; // "카테고리 없음" can't hold shortcuts.
    try {
      await api.setPageCategoryShortcuts(to.key, [...new Set([...to.shortcuts, shortcut])], { ...to.shortcutOrder, [shortcut]: orderKey });
      if (from.key !== to.key) {
        await api.setPageCategoryShortcuts(from.key, from.shortcuts.filter((item) => item !== shortcut), from.shortcutOrder);
      }
    } catch {
      window.alert("순서를 저장하지 못했습니다. 다시 시도해 주세요.");
    }
    await onCategoriesChanged();
  };

  const endCardDrag = () => {
    setDraggedId(null);
    setDropBeforeId(null);
  };

  /** Drag handlers shared by page cards and shortcuts; `nextId` is the entry below. */
  const cardDragProps = (id: string, nextId: string | null) => ({
    draggable: canEdit,
    onDragStart: (event: DragEvent) => {
      // Older Firefox versions only start a drag that carries data.
      event.dataTransfer?.setData("text/plain", id);
      setDraggedId(id);
    },
    onDragOver: (event: DragEvent) => {
      if (!draggedId) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = event.currentTarget.getBoundingClientRect();
      const lowerHalf = event.clientY > rect.top + rect.height / 2;
      setDropBeforeId(draggedId !== id && lowerHalf ? nextId : id);
    },
    onDragEnd: endCardDrag,
  });

  const cardClass = (id: string, extra = "") =>
    [
      "wdb-card",
      extra,
      id === draggedId ? "wdb-card--dragging" : "",
      draggedId && id !== draggedId && id === dropBeforeId ? "wdb-card--drop-before" : "",
    ]
      .filter(Boolean)
      .join(" ");

  const toggleSelect = (id: string) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const bulkSetCategory = async (category: PageCategory | null) => {
    const ids = [...selected];
    setSelected(new Set());
    await Promise.all(
      ids.map((id) => {
        const page = pages.find((p) => p.id === id);
        return page ? api.updatePageMeta(id, { expectedVersion: page.version, category }) : Promise.resolve();
      }),
    );
    await onPagesChanged();
  };

  const bulkArchive = async () => {
    if (!window.confirm(`선택한 ${selected.size}개 자료를 휴지통으로 이동할까요?`)) return;
    const ids = [...selected];
    setSelected(new Set());
    for (const id of ids) {
      await api.deletePage(id, guestName);
    }
    await onPagesChanged();
  };

  const toggleSort = (field: SortField) => {
    setSort((current) => (current.field === field ? { field, dir: current.dir === "asc" ? "desc" : "asc" } : { field, dir: "asc" }));
  };

  return (
    <>
    <div className="wdb">
      <div className="wdb__admin-tools">
        <button type="button" onClick={() => onNavigate("/admin")}>
          ⚙ 설정
        </button>
      </div>
      <div className="wdb__header">
        <h2 className="wdb__title">🗂 Wegoinn DB</h2>
        <div className="wdb__tabs" role="tablist" aria-label="보기 전환">
          <button type="button" className={view === "board" ? "wdb__tab wdb__tab--active" : "wdb__tab"} onClick={() => setView("board")}>
            전체 보드
          </button>
          <button type="button" className={view === "list" ? "wdb__tab wdb__tab--active" : "wdb__tab"} onClick={() => setView("list")}>
            전체 목록
          </button>
        </div>
        <input
          className="wdb__search"
          type="search"
          placeholder="자료명, 설명 검색"
          aria-label="Wegoinn DB 검색"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select className="wdb__filter" aria-label="카테고리 필터" value={categoryFilter} onChange={(e) => setCategoryFilter(e.target.value as CategoryFilter)}>
          <option value="all">전체 카테고리</option>
          {categories.map((category) => (
            <option key={category.key} value={category.key}>
              {category.label}
            </option>
          ))}
          <option value="none">{UNCATEGORIZED_LABEL}</option>
        </select>
        {allTags.length > 0 && (
          <select className="wdb__filter" aria-label="태그 필터" value={tagFilter} onChange={(e) => setTagFilter(e.target.value)}>
            <option value="">전체 태그</option>
            {allTags.map((tag) => (
              <option key={tag} value={tag}>
                {tag}
              </option>
            ))}
          </select>
        )}
        {canEdit && (
          <>
            <button type="button" className="wdb__add-db-btn" onClick={() => setAddingCategory(true)}>
              + DB 추가
            </button>
            <button
              type="button"
              className="wdb__new-btn"
              onClick={() => createInCategory(categoryFilter !== "all" && categoryFilter !== "none" ? categoryFilter : null)}
            >
              + 새 자료
            </button>
          </>
        )}
        <button
          type="button"
          className="wdb__ai-toggle"
          aria-expanded={aiOpen}
          aria-controls="wdb-ai-panel"
          onClick={() => setAiOpen((current) => !current)}
        >
          ✦ DB에 질문 {aiOpen ? "접기" : "펼치기"}
        </button>
      </div>

      <WegoinnAiPanel open={aiOpen} />

      {addingCategory && (
        <div data-save-scope className="wdb-category-create" role="dialog" aria-label="DB 대분류 추가">
          <strong>새 DB 대분류</strong>
          <input
            autoFocus
            value={newCategoryName}
            maxLength={60}
            placeholder="대분류 이름"
            onChange={(event) => setNewCategoryName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void createCategory();
              if (event.key === "Escape") setAddingCategory(false);
            }}
          />
          <input type="color" aria-label="대분류 색상" value={newCategoryColor} onChange={(event) => setNewCategoryColor(event.target.value)} />
          <button type="button" disabled={!newCategoryName.trim() || categoryBusy} data-save-shortcut="save" onClick={() => void createCategory()}>
            {categoryBusy ? "추가 중…" : "추가"}
          </button>
          <button type="button" onClick={() => setAddingCategory(false)}>취소</button>
        </div>
      )}

      {selected.size > 0 && (
        <div className="wdb__bulkbar">
          <span>{selected.size}개 선택됨</span>
          <select
            aria-label="카테고리 일괄 변경"
            defaultValue=""
            onChange={(e) => {
              const v = e.target.value;
              if (v) bulkSetCategory(v === "none" ? null : (v as PageCategory));
              e.target.value = "";
            }}
          >
            <option value="" disabled>
              카테고리로 이동…
            </option>
            {categories.map((category) => (
              <option key={category.key} value={category.key}>
                {category.label}
              </option>
            ))}
            <option value="none">{UNCATEGORIZED_LABEL}</option>
          </select>
          <button type="button" onClick={bulkArchive}>
            보관(휴지통으로)
          </button>
          <button type="button" onClick={() => setSelected(new Set())}>
            선택 해제
          </button>
        </div>
      )}

      {roots.length === 0 ? (
        <div className="wdb__empty">
          <p>아직 등록된 자료가 없습니다.</p>
          {canEdit && <p>위쪽의 &quot;+ 새 자료&quot; 버튼으로 첫 자료를 만들어보세요.</p>}
        </div>
      ) : filtered.length === 0 ? (
        <div className="wdb__empty">
          <p>조건에 맞는 자료가 없습니다.</p>
        </div>
      ) : view === "board" ? (
        <div className="wdb-board">
          {columns.map((col) => (
            <div
              key={col.key ?? "none"}
              className="wdb-board__col"
              onContextMenu={(event) => {
                event.preventDefault();
                setCategoryMenu({
                  category: categories.find((category) => category.key === col.key) ?? null,
                  label: col.label,
                  x: event.clientX,
                  y: event.clientY,
                });
              }}
              onDragOver={(event: DragEvent) => {
                if (draggedId) event.preventDefault();
              }}
              onDrop={(event: DragEvent) => {
                event.preventDefault();
                if (draggedId) void moveEntry(draggedId, col.key, dropBeforeId);
                endCardDrag();
              }}
            >
              <div
                className={
                  col.key !== null && dragOverCategoryKey === col.key ? "wdb-board__col-title wdb-board__col-title--drop" : "wdb-board__col-title"
                }
                draggable={canEdit && col.key !== null}
                onDragStart={(event: DragEvent) => {
                  if (!col.key) return;
                  event.stopPropagation();
                  setDraggedCategoryKey(col.key);
                }}
                onDragOver={(event: DragEvent) => {
                  if (!draggedCategoryKey || !col.key || draggedCategoryKey === col.key) return;
                  event.preventDefault();
                  event.stopPropagation();
                  setDragOverCategoryKey(col.key);
                }}
                onDrop={(event: DragEvent) => {
                  if (!draggedCategoryKey || !col.key) return;
                  event.preventDefault();
                  event.stopPropagation();
                  void reorderCategories(draggedCategoryKey, col.key);
                  setDraggedCategoryKey(null);
                  setDragOverCategoryKey(null);
                }}
                onDragEnd={() => {
                  setDraggedCategoryKey(null);
                  setDragOverCategoryKey(null);
                }}
              >
                <span className="wdb-board__col-dot" style={{ background: col.color }} />
                {col.label}
                <span className="wdb-board__col-count">{col.items.length}</span>
                <EditCountBadge count={pendingEdits.byCategory.get(col.key ?? UNCATEGORIZED_KEY) ?? 0} />
                {canEdit && col.key !== null && (
                  <button
                    type="button"
                    className="wdb-board__col-delete"
                    title="카테고리 삭제"
                    onClick={(event) => {
                      event.stopPropagation();
                      void deleteCategory(col.key!);
                    }}
                  >
                    🗑
                  </button>
                )}
              </div>
              {col.entries.map(({ id, page, shortcut }, index) => {
                const dragProps = cardDragProps(id, col.entries[index + 1]?.id ?? null);
                if (shortcut) {
                  return (
                    // Not a <button>: Firefox can't drag those.
                    <div
                      key={id}
                      role="button"
                      tabIndex={0}
                      className={cardClass(id, "wdb-card--shortcut")}
                      {...dragProps}
                      onClick={() => onNavigate(SHORTCUT_TARGETS[shortcut].path)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") onNavigate(SHORTCUT_TARGETS[shortcut].path);
                      }}
                    >
                      <span>{SHORTCUT_TARGETS[shortcut].icon} {menuLabels[shortcut]}</span>
                      <span aria-hidden="true">↗</span>
                    </div>
                  );
                }
                return (
                <div
                  key={page.id}
                  className={cardClass(id)}
                  {...dragProps}
                  onClick={() => onPeekPage(page.id)}
                >
                  <div className="wdb-card__title">
                    <HighlightedText text={page.title || "제목 없음"} query={query} />
                    <EditDot show={pendingEdits.pageIdsWithAncestors.has(page.id)} />
                  </div>
                  {page.description && (
                    <div className="wdb-card__desc">
                      <HighlightedText text={page.description} query={query} />
                    </div>
                  )}
                  {(page.tags.length > 0 || page.dueDate) && (
                    <div className="wdb-card__meta">
                      <TagChips tags={page.tags} />
                      {page.dueDate && <span className="wdb-card__date">{formatKoreanDate(page.dueDate)}</span>}
                    </div>
                  )}
                </div>
                );
              })}
              {canEdit && (
                <button type="button" className="wdb-board__add" onClick={() => createInCategory(col.key)}>
                  + 신규 item
                </button>
              )}
            </div>
          ))}
        </div>
      ) : (
        <div className="wdb-table-wrap">
          <table className="wdb-table">
            <thead>
              <tr>
                <th className="wdb-table__checkcol">
                  <input
                    type="checkbox"
                    aria-label="전체 선택"
                    checked={selected.size > 0 && selected.size === sortedList.length}
                    onChange={(e) => setSelected(e.target.checked ? new Set(sortedList.map((p) => p.id)) : new Set())}
                  />
                </th>
                <SortableHeader field="title" sort={sort} onToggle={toggleSort}>
                  자료명
                </SortableHeader>
                <SortableHeader field="category" sort={sort} onToggle={toggleSort}>
                  카테고리
                </SortableHeader>
                <th>설명</th>
                <th>태그</th>
                <SortableHeader field="date" sort={sort} onToggle={toggleSort}>
                  날짜
                </SortableHeader>
                <SortableHeader field="updatedAt" sort={sort} onToggle={toggleSort}>
                  마지막 수정일
                </SortableHeader>
                <th>수정자</th>
              </tr>
            </thead>
            <tbody>
              {sortedList.map((page) => (
                <tr key={page.id} className={selected.has(page.id) ? "wdb-table__row wdb-table__row--selected" : "wdb-table__row"}>
                  <td onClick={(e) => e.stopPropagation()}>
                    <input type="checkbox" aria-label={`${page.title} 선택`} checked={selected.has(page.id)} onChange={() => toggleSelect(page.id)} />
                  </td>
                  <td>
                    <button type="button" className="wdb-table__title" onClick={() => onPeekPage(page.id)}>
                      <HighlightedText text={page.title || "제목 없음"} query={query} />
                    </button>
                    <EditDot show={pendingEdits.pageIdsWithAncestors.has(page.id)} />
                  </td>
                  <td>
                    <CategoryBadge category={page.category} categories={categories} />
                  </td>
                  <td className="wdb-table__desc">{page.description ?? ""}</td>
                  <td>
                    <TagChips tags={page.tags} />
                  </td>
                  <td>{formatKoreanDate(page.dueDate) ?? ""}</td>
                  <td>{formatKoreanDate(page.updatedAt.slice(0, 10))}</td>
                  <td>{page.updatedBy ? memberName(members, page.updatedBy) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
    {categoryMenu && (
      <CategoryMenu
        menu={categoryMenu}
        canEdit={canEdit}
        onNavigate={onNavigate}
        onCategoriesChanged={onCategoriesChanged}
        onClose={closeCategoryMenu}
      />
    )}
    <ActivityFeedBar
      key={guestName}
      guestName={guestName}
      items={activityItems}
      pages={pages}
      members={members}
      categories={categories}
      onAck={ackActivityItem}
      onAckAll={ackAllActivity}
      onOpenPage={onPeekPage}
      onOpenSchedule={openActivitySchedule}
    />
    {activitySchedule && (
      <ScheduleModal
        mode="edit"
        initial={{
          title: activitySchedule.title,
          description: activitySchedule.description ?? "",
          startDate: activitySchedule.dueDate ?? todayKey(),
          endDate: activitySchedule.endDate ?? activitySchedule.dueDate ?? todayKey(),
          startTime: activitySchedule.startTime ?? "",
          endTime: activitySchedule.endTime ?? "",
          allDay: activitySchedule.allDay,
          category: activitySchedule.category,
        }}
        authorName={activitySchedule.authorName || memberName(members, activitySchedule.createdBy)}
        readOnly={activityScheduleReadOnly}
        categories={categories}
        highlightFields={activityScheduleFields}
        onAck={activityScheduleItemId ? ackActivitySchedule : undefined}
        onSave={async (values) => {
          await updateActivitySchedule(activitySchedule, values);
          closeActivitySchedule();
        }}
        onCancel={closeActivitySchedule}
      />
    )}
    </>
  );
}

const ACTIVITY_FIELD_LABELS: Record<string, string> = {
  title: "제목",
  category: "카테고리",
  description: "설명",
  assigneeId: "담당자",
  dueDate: "마감일",
  endDate: "종료일",
  startTime: "시작 시간",
  endTime: "종료 시간",
  allDay: "종일 여부",
  tags: "태그",
  textColor: "글자색",
  highlightColor: "강조색",
};

function describeActivity(item: ActivityFeedItemDTO): string {
  // A new page is usually titled/filled in right after it's created, so its
  // latest entry is an edit — still announce it as new until it's acked.
  if (item.isNew) return "신규 추가";
  switch (item.action) {
    case "page.created":
      return "신규 추가";
    case "content.updated":
      return "본문 내용 수정";
    case "status.changed": {
      const from = item.metadata.from as string | undefined;
      const to = item.metadata.to as string | undefined;
      if (!from || !to) return "상태 변경";
      return `상태 변경: ${STATUS_LABELS[from as keyof typeof STATUS_LABELS] ?? from} → ${STATUS_LABELS[to as keyof typeof STATUS_LABELS] ?? to}`;
    }
    case "attachment.uploaded": {
      const fileName = item.metadata.fileName as string | undefined;
      return fileName ? `파일 첨부: ${fileName}` : "파일 첨부";
    }
    case "page.updated": {
      const fields = Array.isArray(item.metadata.fields) ? (item.metadata.fields as string[]) : [];
      const labels = fields.map((field) => ACTIVITY_FIELD_LABELS[field] ?? field);
      return labels.length > 0 ? `${labels.join(", ")} 수정` : "정보 수정";
    }
    default:
      return "수정";
  }
}

// Pinned to the very bottom of the Wegoinn DB view. Shared team-wide feed of
// recent edits, but each entry's "V" only dismisses it for the user who
// clicked it (see useActivityFeed) — teammates who haven't acked it yet
// keep seeing it.
function ActivityFeedBar({
  guestName,
  items,
  pages,
  members,
  categories,
  onAck,
  onAckAll,
  onOpenPage,
  onOpenSchedule,
}: {
  guestName: string;
  items: ActivityFeedItemDTO[];
  pages: PageSummaryDTO[];
  members: TeamMemberDTO[];
  categories: PageCategoryDTO[];
  onAck: (id: string) => void;
  onAckAll: () => void;
  onOpenPage: (id: string) => void;
  onOpenSchedule: (page: PageSummaryDTO, item: ActivityFeedItemDTO, history: boolean) => void;
}) {
  const [showHistory, setShowHistory] = useState(false);
  const [historyItems, setHistoryItems] = useState<ActivityFeedItemDTO[]>([]);
  const [historyStatus, setHistoryStatus] = useState<"loading" | "ready" | "error">("loading");

  useEffect(() => {
    if (!showHistory || !guestName) return;
    let cancelled = false;
    api.listActivityFeed(guestName, true).then(({ items }) => {
      if (cancelled) return;
      setHistoryItems(items);
      setHistoryStatus("ready");
    }).catch(() => {
      if (!cancelled) setHistoryStatus("error");
    });
    return () => { cancelled = true; };
  }, [guestName, showHistory]);

  const activePages = new Map(pages.filter((page) => !page.isDeleted).map((page) => [page.id, page]));
  const visibleItems = (showHistory ? historyItems : items).flatMap((item) => {
    const page = item.pageId ? activePages.get(item.pageId) : undefined;
    return page || (showHistory && item.historyPage) ? [{ item, page }] : [];
  });
  if (!guestName) return null;
  return (
    <div className="wdb-activity-bar" role="region" aria-label="최근 수정 알림">
      <div className="wdb-activity-bar__header">
        <span className="wdb-activity-bar__title">
          {showHistory ? "과거 수정 내역" : `최근 수정 ${visibleItems.length}건`}
        </span>
        <div className="wdb-activity-bar__actions">
          <button
            type="button"
            className="wdb-activity-bar__ack-all"
            aria-expanded={showHistory}
            onClick={() => {
              if (!showHistory) {
                setHistoryItems([]);
                setHistoryStatus("loading");
              }
              setShowHistory(!showHistory);
            }}
          >
            {showHistory ? "과거 수정 내역 닫기" : "과거 수정건 확인하기"}
          </button>
          <button type="button" className="wdb-activity-bar__ack-all" onClick={onAckAll} disabled={items.length === 0 || showHistory}>
            ✓ 전체 확인
          </button>
        </div>
      </div>
      <div className="wdb-activity-bar__rows">
        {showHistory && visibleItems.length === 0 && (
          <p className="wdb-activity-bar__message" role="status">
            {historyStatus === "loading" && "수정 내역을 불러오는 중입니다."}
            {historyStatus === "error" && "수정 내역을 불러오지 못했습니다. 닫고 다시 열어주세요."}
            {historyStatus === "ready" && "최근 수정 내역이 없습니다."}
          </p>
        )}
        {visibleItems.map(({ item, page }) => {
          const category = page ? resolvePageCategory(page, activePages) : null;
          const categoryDef = categories.find((c) => c.key === category);
          const categoryLabel = categoryDef?.label ?? (category || UNCATEGORIZED_LABEL);
          const categoryColor = categoryDef?.color ?? UNCATEGORIZED_COLOR;
          return (
            <div key={item.id} className="wdb-activity-bar__row">
              {!showHistory && <button
                type="button"
                className="wdb-activity-bar__ack"
                aria-label="확인 (목록에서 지우기)"
                title="확인"
                onClick={() => onAck(item.id)}
              >
                ✓
              </button>}
              <button
                type="button"
                className="wdb-activity-bar__body"
                disabled={!page || item.historyPage?.deleted}
                onClick={() => {
                  if (!page || item.historyPage?.deleted) return;
                  // A schedule (calendar-view page) always carries an endDate;
                  // only ScheduleModal ever sets that field, so this alone
                  // tells a schedule edit apart from a regular page edit.
                  if (page.endDate != null) onOpenSchedule(page, item, showHistory);
                  else onOpenPage(page.id);
                }}
              >
                <span className="wdb-activity-bar__category" style={{ color: categoryColor, background: `${categoryColor}1f` }}>
                  {categoryLabel}
                </span>
                <span className="wdb-activity-bar__page">{item.historyPage?.title ?? page?.title}</span>
                <span className="wdb-activity-bar__desc">
                  {item.historyPage?.contentUnavailable ? "수정된 페이지 및 삭제된 내용" : describeActivity(item)}
                </span>
                <span className="wdb-activity-bar__actor">
                  {item.actorName || (item.actorId ? memberName(members, item.actorId) : "알 수 없음")}
                </span>
                {showHistory && (
                  <time className="wdb-activity-bar__actor" dateTime={item.createdAt}>
                    {new Date(item.createdAt).toLocaleString("ko-KR")}
                  </time>
                )}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function SortableHeader({
  field,
  sort,
  onToggle,
  children,
}: {
  field: SortField;
  sort: { field: SortField; dir: "asc" | "desc" };
  onToggle: (field: SortField) => void;
  children: ReactNode;
}) {
  const active = sort.field === field;
  return (
    <th>
      <button type="button" className="wdb-table__sort" onClick={() => onToggle(field)}>
        {children}
        {active && <span className="wdb-table__sort-arrow">{sort.dir === "asc" ? "▲" : "▼"}</span>}
      </button>
    </th>
  );
}
