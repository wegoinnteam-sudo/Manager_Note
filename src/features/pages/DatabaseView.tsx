import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  DatabaseViewFilter,
  DatabaseViewGroupBy,
  DatabaseViewProperty,
  DatabaseViewSort,
  DatabaseTemplate,
  HandoffStatus,
  PageCategory,
  PageCategoryDTO,
  PageBlock,
  PageSummaryDTO,
  TeamMemberDTO,
  UserDTO,
} from "@shared/types";
import { CATEGORY_LABELS, PAGE_CATEGORIES, UNCATEGORIZED_LABEL } from "@shared/types";
import { api } from "@/lib/api";
import { StatusBadge, STATUS_LABELS, nextStatus } from "@/features/status/Status";
import { memberName } from "@/hooks/useTeamMembers";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { authorKey, colorForAuthorName, getAuthorColor } from "@/lib/authorColors";
import { layoutWeekSegments } from "./calendarLayout";
import { ScheduleModal, type ScheduleFormValues } from "./ScheduleModal";
import { Modal } from "@/components/Modal";

const STATUS_ORDER: HandoffStatus[] = ["in_progress", "handoff_pending", "done", "on_hold"];

export type DatabaseViewType = "table" | "board" | "gallery" | "calendar" | "timeline" | "chart" | "list";

const VIEW_TYPE_LABELS: Record<DatabaseViewType, string> = {
  table: "표",
  board: "보드",
  gallery: "갤러리",
  calendar: "캘린더",
  timeline: "타임라인",
  chart: "차트",
  list: "리스트",
};

const PROPERTY_LABELS: Record<DatabaseViewProperty, string> = {
  status: "상태",
  category: "카테고리",
  description: "설명",
  tags: "태그",
  assigneeId: "담당자",
  authorName: "작성자",
  dueDate: "마감일",
  updatedAt: "최근 수정",
  overdue: "기한 지남",
  daysRemaining: "남은 일수",
  subItems: "하위 항목",
};

const DEFAULT_PROPERTIES: DatabaseViewProperty[] = ["category", "description", "tags", "status", "assigneeId", "dueDate"];

type DbViewBlock = Extract<PageBlock, { type: "database_view" }>;

type PatchFields = {
  status?: HandoffStatus;
  category?: PageCategory | null;
  description?: string | null;
  tags?: string[];
  assigneeId?: string | null;
  dueDate?: string | null;
};
type TemplateDraft = {
  id?: string;
  name: string;
  title: string;
  status: HandoffStatus;
  assigneeId: string;
  dueDate: string;
  body: string;
};

function fieldValue(c: PageSummaryDTO, field: DatabaseViewSort["field"], members: TeamMemberDTO[]): string {
  switch (field) {
    case "title":
      return c.title;
    case "status":
      return c.status;
    case "category":
      return c.category ?? "";
    case "description":
      return c.description ?? "";
    case "tags":
      return c.tags.join(", ");
    case "assigneeId":
      return c.assigneeId ?? "";
    case "authorName":
      return authorKey(c, members);
    case "dueDate":
      return c.dueDate ?? "";
    case "updatedAt":
      return c.updatedAt;
    default:
      return "";
  }
}

function matchesFilter(c: PageSummaryDTO, f: DatabaseViewFilter, members: TeamMemberDTO[]): boolean {
  const value = fieldValue(c, f.field, members);
  switch (f.op) {
    case "eq":
      return value === (f.value ?? "");
    case "neq":
      return value !== (f.value ?? "");
    case "contains":
      return value.toLocaleLowerCase().includes((f.value ?? "").toLocaleLowerCase());
    case "notContains":
      return !value.toLocaleLowerCase().includes((f.value ?? "").toLocaleLowerCase());
    case "isEmpty":
      return !value;
    case "isNotEmpty":
      return !!value;
    default:
      return true;
  }
}

const WEEKDAY_LABELS = ["일", "월", "화", "수", "목", "금", "토"];

// Compact "YYYY.MM.DD" form used for the peek panel's schedule-period label,
// shown as a "start ~ end" range when the schedule spans more than one day.
function compactDateLabel(dateKey: string): string {
  return dateKey.replaceAll("-", ".");
}

function scheduleRangeLabel(startDate: string, endDate: string): string {
  return startDate === endDate ? compactDateLabel(startDate) : `${compactDateLabel(startDate)} ~ ${compactDateLabel(endDate)}`;
}

export function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export function canManageSchedule(item: PageSummaryDTO, user: UserDTO | null): boolean {
  return !!user && (user.role === "admin" || item.createdBy === user.id);
}

function daysUntil(date: string | null): number | null {
  if (!date) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const due = new Date(`${date}T00:00:00`);
  return Math.ceil((due.getTime() - today.getTime()) / 86_400_000);
}

function FormulaValue({ page, property, subItemCount = 0 }: { page: PageSummaryDTO; property: DatabaseViewProperty; subItemCount?: number }) {
  if (property === "overdue") {
    const days = daysUntil(page.dueDate);
    return days !== null && days < 0 && page.status !== "done" ? <span className="db-formula db-formula--overdue">기한 지남</span> : <span className="db-formula">—</span>;
  }
  if (property === "daysRemaining") {
    const days = daysUntil(page.dueDate);
    return <span className="db-formula">{days === null ? "—" : days === 0 ? "오늘" : days > 0 ? `${days}일 남음` : `${Math.abs(days)}일 지남`}</span>;
  }
  if (property === "subItems") {
    return <span className="db-formula">{subItemCount}</span>;
  }
  return null;
}

export function DatabaseView({
  block,
  parentId,
  pages,
  members,
  editable,
  onOpenPage,
  onPagesChanged,
  onPatch,
  onDuplicate,
  onRemove,
  guestName,
  guestColors,
  categories,
}: {
  block: DbViewBlock;
  parentId: string;
  pages: PageSummaryDTO[];
  members: TeamMemberDTO[];
  editable: boolean;
  onOpenPage: (id: string) => void;
  onPagesChanged: () => void;
  onPatch: (patch: Partial<DbViewBlock>) => void;
  onDuplicate: () => void;
  onRemove: () => void;
  guestName?: string;
  guestColors: Record<string, string>;
  // Wegoinn DB's admin-managed category list — used for the calendar's own
  // schedule category (so it matches what the activity feed shows), while
  // table/board/chart views here keep the separate fixed PAGE_CATEGORIES set.
  categories: PageCategoryDTO[];
}) {
  const view = block.view;
  const properties = block.properties ?? DEFAULT_PROPERTIES;
  const filter = block.filter ?? null;
  const sort = block.sort ?? null;
  const groupBy = block.groupBy ?? "status";
  const sourceParentId = block.sourcePageId ?? parentId;
  const locked = block.locked ?? false;

  const [menuOpen, setMenuOpen] = useState<null | "root" | "edit">(null);
  const [renaming, setRenaming] = useState(false);
  const [nameDraft, setNameDraft] = useState(block.name ?? "");
  const [copied, setCopied] = useState(false);
  const [creating, setCreating] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [templateDraft, setTemplateDraft] = useState<TemplateDraft | null>(null);
  const menuWrapRef = useRef<HTMLDivElement | null>(null);
  const currentUser = useCurrentUser();

  // Calendar schedule modal target — kept as separate pieces (not one boolean
  // + a combined draft object) so a stale range/schedule from a previous open
  // can never leak into the next: closing always resets both to null.
  const [selectedDateRange, setSelectedDateRange] = useState<{ start: string; end: string } | null>(null);
  const [selectedSchedule, setSelectedSchedule] = useState<PageSummaryDTO | null>(null);
  const [isScheduleModalOpen, setScheduleModalOpen] = useState(false);
  const [scheduleModalReadOnly, setScheduleModalReadOnly] = useState(false);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuWrapRef.current && !menuWrapRef.current.contains(e.target as Node)) {
        setMenuOpen(null);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [menuOpen]);

  const allChildren = useMemo(
    () => pages.filter((p) => p.parentId === sourceParentId && !p.isDeleted).sort((a, b) => a.orderKey - b.orderKey),
    [pages, sourceParentId],
  );

  const filteredChildren = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase();
    return allChildren.filter((child) => {
      if (filter && !matchesFilter(child, filter, members)) return false;
      if (!query) return true;
      const categoryLabel = child.category
        ? categories.find((c) => c.key === child.category)?.label ?? CATEGORY_LABELS[child.category] ?? child.category
        : "";
      return [child.title, child.description ?? "", child.tags.join(" "), categoryLabel]
        .some((value) => value.toLocaleLowerCase().includes(query));
    });
  }, [allChildren, filter, searchQuery, members, categories]);
  const subItemCounts = useMemo(() => {
    const counts = new Map<string, number>();
    pages.forEach((page) => {
      if (page.parentId && !page.isDeleted) counts.set(page.parentId, (counts.get(page.parentId) ?? 0) + 1);
    });
    return counts;
  }, [pages]);

  const children = useMemo(() => {
    if (!sort) return filteredChildren;
    const dir = sort.direction === "asc" ? 1 : -1;
    return [...filteredChildren].sort((a, b) => {
      const va = fieldValue(a, sort.field, members);
      const vb = fieldValue(b, sort.field, members);
      return va < vb ? -dir : va > vb ? dir : 0;
    });
  }, [filteredChildren, sort, members]);

  const presentAuthors = useMemo(() => {
    const seen = new Set<string>();
    allChildren.forEach((child) => {
      if (child.dueDate) seen.add(authorKey(child, members));
    });
    return [...seen];
  }, [allChildren, members]);

  const authorFilter: string | null =
    filter && filter.field === "authorName" && filter.op === "eq" ? (filter.value ?? "") : null;

  const onToggleAuthorFilter = (authorName: string) => {
    if (authorFilter === authorName) onPatch({ filter: null });
    else onPatch({ filter: { field: "authorName", op: "eq", value: authorName } });
  };

  const openCreateModal = (start: string, end: string) => {
    setSelectedDateRange({ start, end });
    setSelectedSchedule(null);
    setScheduleModalReadOnly(false);
    setScheduleModalOpen(true);
  };

  const openEditModal = (item: PageSummaryDTO) => {
    setSelectedSchedule(item);
    setSelectedDateRange(null);
    setScheduleModalReadOnly(false);
    setScheduleModalOpen(true);
  };

  // Clicking a schedule on the calendar: same form as "일정 추가", pre-filled and
  // editable for the author/admin; view-only (no save) for everyone else.
  const openScheduleModal = (item: PageSummaryDTO) => {
    setSelectedSchedule(item);
    setSelectedDateRange(null);
    setScheduleModalReadOnly(!editable || !canManageSchedule(item, currentUser));
    setScheduleModalOpen(true);
  };

  const closeScheduleModal = () => {
    setScheduleModalOpen(false);
    setSelectedDateRange(null);
    setSelectedSchedule(null);
    setScheduleModalReadOnly(false);
  };

  const createSchedule = async (values: ScheduleFormValues) => {
    let page = await api.createPage({
      parentId: sourceParentId,
      title: values.title.trim() || "제목 없음",
      category: values.category,
      description: values.description || null,
      authorName: guestName,
    });
    await api.updatePageMeta(page.id, {
      expectedVersion: page.version,
      dueDate: values.startDate,
      endDate: values.endDate,
      startTime: values.allDay ? null : values.startTime || null,
      endTime: values.allDay ? null : values.endTime || null,
      allDay: values.allDay,
    });
    onPagesChanged();
  };

  const updateSchedule = async (page: PageSummaryDTO, values: ScheduleFormValues) => {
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
    onPagesChanged();
  };

  const deleteSchedule = async (pageId: string) => {
    await api.deletePage(pageId, guestName);
    onPagesChanged();
  };

  const patch = async (child: PageSummaryDTO, fields: PatchFields) => {
    if (!editable) return;
    await api.updatePageMeta(child.id, { expectedVersion: child.version, ...fields });
    onPagesChanged();
  };

  const copyLink = async () => {
    const url = `${window.location.origin}/page/${parentId}#block-${block.id}`;
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const commitName = () => {
    if (locked) return;
    onPatch({ name: nameDraft.trim() || undefined });
    setRenaming(false);
  };

  const createItem = async (template?: DatabaseTemplate) => {
    if (!editable || creating) return;
    setCreating(true);
    try {
      let page = await api.createPage({ parentId: sourceParentId, title: template?.title || "제목 없음", authorName: guestName });
      if (template && (template.status || template.assigneeId !== undefined || template.dueDate !== undefined)) {
        page = await api.updatePageMeta(page.id, {
          expectedVersion: page.version,
          status: template.status,
          assigneeId: template.assigneeId,
          dueDate: template.dueDate,
        });
      }
      if (template?.content.blocks.length) {
        page = await api.updatePageContent(page.id, page.version, template.content);
      }
      onPagesChanged();
      onOpenPage(page.id);
    } finally {
      setCreating(false);
    }
  };

  const saveTemplate = (draft: TemplateDraft) => {
    const template: DatabaseTemplate = {
      id: draft.id ?? crypto.randomUUID(),
      name: draft.name.trim() || "새 템플릿",
      title: draft.title.trim() || "제목 없음",
      status: draft.status,
      assigneeId: draft.assigneeId || null,
      dueDate: draft.dueDate || null,
      content: {
        blocks: draft.body.trim()
          ? [{ id: crypto.randomUUID(), type: "paragraph", text: draft.body }]
          : [],
      },
    };
    const templates = block.templates ?? [];
    onPatch({
      templates: draft.id
        ? templates.map((item) => (item.id === draft.id ? template : item))
        : [...templates, template],
    });
    setTemplateDraft(null);
  };

  const viewName = block.name?.trim() || VIEW_TYPE_LABELS[view];

  return (
    <div className="db-view">
      <div className="db-view__header">
        {renaming ? (
          <input
            className="db-view__name-input"
            autoFocus
            value={nameDraft}
            onChange={(e) => setNameDraft(e.target.value)}
            data-save-on-blur
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === "Enter") commitName();
              if (e.key === "Escape") setRenaming(false);
            }}
          />
        ) : (
          <span className="db-view__name">{viewName}</span>
        )}
        <div className="db-view__tabs" aria-label="데이터베이스 보기">
          {(Object.keys(VIEW_TYPE_LABELS) as DatabaseViewType[]).map((type) => (
            <button
              key={type}
              type="button"
              className={type === view ? "db-view__tab db-view__tab--active" : "db-view__tab"}
              disabled={!editable || locked}
              onClick={() => onPatch({ view: type })}
            >
              {VIEW_TYPE_LABELS[type]}
            </button>
          ))}
        </div>
        {editable && (
          <>
            <button
              type="button"
              className="db-view__new-btn"
              disabled={creating}
              aria-label={view === "calendar" ? "일정 추가" : "새로 만들기"}
              onClick={() => {
                if (view === "calendar") {
                  const today = todayKey();
                  openCreateModal(today, today);
                } else {
                  createItem();
                }
              }}
            >
              {view === "calendar" ? "+ 일정 추가" : creating ? "추가 중…" : "새로 만들기"}
            </button>
            <select
              className="db-view__template-select"
              aria-label="데이터베이스 템플릿"
              value=""
              disabled={creating}
              onChange={(e) => {
                const value = e.target.value;
                if (value === "__new__") {
                  setTemplateDraft({
                    name: "",
                    title: "",
                    status: "in_progress",
                    assigneeId: "",
                    dueDate: "",
                    body: "",
                  });
                  return;
                }
                const template = block.templates?.find((item) => item.id === value);
                if (template) createItem(template);
              }}
            >
              <option value="">▼</option>
              {(block.templates ?? []).map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
              {!locked && <option value="__new__">+ 새 템플릿</option>}
            </select>
          </>
        )}
        {editable && (
          <div className="db-view__menu-wrap" ref={menuWrapRef}>
            <button type="button" className="db-view__menu-btn" onClick={() => setMenuOpen(menuOpen ? null : "root")} title="보기 설정">
              ⋯
            </button>
            {menuOpen === "root" && (
              <div className="db-view-menu">
                {!locked && (
                  <>
                    <button
                      type="button"
                      className="db-view-menu__item"
                      onClick={() => {
                        setNameDraft(block.name ?? "");
                        setRenaming(true);
                        setMenuOpen(null);
                      }}
                    >
                      이름 바꾸기
                    </button>
                    <button type="button" className="db-view-menu__item" onClick={() => setMenuOpen("edit")}>
                      보기 편집
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className="db-view-menu__item"
                  onClick={() => {
                    onPatch({ locked: !locked });
                    setMenuOpen(null);
                  }}
                >
                  {locked ? "데이터베이스 잠금 해제" : "데이터베이스 잠금"}
                </button>
                <button type="button" className="db-view-menu__item" onClick={copyLink}>
                  {copied ? "복사됨!" : "보기 링크 복사"}
                </button>
                <button
                  type="button"
                  className="db-view-menu__item"
                  onClick={() => {
                    onDuplicate();
                    setMenuOpen(null);
                  }}
                >
                  보기 복제
                </button>
                <button
                  type="button"
                  className="db-view-menu__item db-view-menu__item--danger"
                  onClick={() => {
                    onRemove();
                    setMenuOpen(null);
                  }}
                >
                  보기 삭제
                </button>
              </div>
            )}
            {menuOpen === "edit" && (
              <DatabaseViewEditPanel
                view={view}
                properties={properties}
                filter={filter}
                sort={sort}
                groupBy={groupBy}
                members={members}
                pages={pages}
                sourcePageId={sourceParentId}
                currentPageId={parentId}
                categories={categories}
                onChange={(p) => onPatch(p)}
                onClose={() => setMenuOpen(null)}
              />
            )}
          </div>
        )}
      </div>
      <div className="db-view__search">
        <input
          type="search"
          value={searchQuery}
          onChange={(event) => setSearchQuery(event.target.value)}
          placeholder="현재 데이터베이스 검색…"
          aria-label="현재 데이터베이스 검색"
        />
        {searchQuery && <button type="button" onClick={() => setSearchQuery("")}>지우기</button>}
      </div>
      {isScheduleModalOpen && (
        <ScheduleModal
          mode={selectedSchedule ? "edit" : "create"}
          initial={
            selectedSchedule
              ? {
                  title: selectedSchedule.title,
                  description: selectedSchedule.description ?? "",
                  startDate: selectedSchedule.dueDate ?? todayKey(),
                  endDate: selectedSchedule.endDate ?? selectedSchedule.dueDate ?? todayKey(),
                  startTime: selectedSchedule.startTime ?? "",
                  endTime: selectedSchedule.endTime ?? "",
                  allDay: selectedSchedule.allDay,
                  category: selectedSchedule.category,
                }
              : {
                  title: "",
                  description: "",
                  startDate: selectedDateRange?.start ?? todayKey(),
                  endDate: selectedDateRange?.end ?? todayKey(),
                  startTime: "",
                  endTime: "",
                  allDay: true,
                  category: null,
                }
          }
          authorName={
            selectedSchedule
              ? selectedSchedule.authorName || memberName(members, selectedSchedule.createdBy)
              : guestName ?? currentUser?.name ?? "-"
          }
          readOnly={scheduleModalReadOnly}
          categories={categories}
          onSave={async (values) => {
            if (selectedSchedule) await updateSchedule(selectedSchedule, values);
            else await createSchedule(values);
            closeScheduleModal();
          }}
          onCancel={closeScheduleModal}
        />
      )}
      {templateDraft && (
        <DatabaseTemplateEditor
          draft={templateDraft}
          members={members}
          onChange={setTemplateDraft}
          onSave={() => saveTemplate(templateDraft)}
          onCancel={() => setTemplateDraft(null)}
        />
      )}
      {!locked && (block.templates?.length ?? 0) > 0 && (
        <div className="db-template-list">
          {(block.templates ?? []).map((template) => (
            <div key={template.id} className="db-template-list__item">
              <span>{template.name}</span>
              <button
                type="button"
                onClick={() =>
                  setTemplateDraft({
                    id: template.id,
                    name: template.name,
                    title: template.title,
                    status: template.status ?? "in_progress",
                    assigneeId: template.assigneeId ?? "",
                    dueDate: template.dueDate ?? "",
                    body:
                      template.content.blocks
                        .map((item) => (item.type === "paragraph" ? item.text : null))
                        .filter((text): text is string => text !== null)
                        .join("\n") ?? "",
                  })
                }
              >
                편집
              </button>
              <button
                type="button"
                onClick={() =>
                  onPatch({
                    templates: [
                      ...(block.templates ?? []),
                      { ...template, id: crypto.randomUUID(), name: `${template.name} 복사본` },
                    ],
                  })
                }
              >
                복제
              </button>
              <button type="button" onClick={() => onPatch({ templates: block.templates?.filter((item) => item.id !== template.id) })}>
                삭제
              </button>
            </div>
          ))}
        </div>
      )}

      {children.length === 0 && view !== "calendar" ? (
        <div className="db-view--empty">
          <span>아직 항목이 없습니다.</span>
          {editable && (
            <button type="button" disabled={creating} onClick={() => createItem()}>
              + 새 페이지
            </button>
          )}
        </div>
      ) : view === "table" ? (
        <TableView children={children} members={members} properties={properties} subItemCounts={subItemCounts} editable={editable} onOpenPage={onOpenPage} patch={patch} />
      ) : view === "board" ? (
        <BoardView children={children} members={members} groupBy={groupBy} editable={editable} onOpenPage={onOpenPage} patch={patch} />
      ) : view === "gallery" ? (
        <GalleryView children={children} members={members} properties={properties} subItemCounts={subItemCounts} onOpenPage={onOpenPage} />
      ) : view === "list" ? (
        <ListView children={children} members={members} properties={properties} subItemCounts={subItemCounts} onOpenPage={onOpenPage} />
      ) : view === "timeline" ? (
        <TimelineView items={children} onOpenPage={onOpenPage} />
      ) : view === "chart" ? (
        <SummaryChartView items={children} />
      ) : (
        <CalendarGrid
          blockId={block.id}
          items={children}
          members={members}
          currentUser={currentUser}
          onRequestView={openScheduleModal}
          editable={editable}
          size={block.calendarSize ?? 64}
          onResize={(size) => onPatch({ calendarSize: size })}
          width={block.calendarWidth ?? 0}
          onResizeWidth={(width) => onPatch({ calendarWidth: width })}
          onCreateOnDate={editable ? (date) => openCreateModal(date, date) : undefined}
          onRequestCreate={editable ? openCreateModal : undefined}
          onRequestEdit={editable ? openEditModal : undefined}
          onDeleteSchedule={deleteSchedule}
          presentAuthors={presentAuthors}
          authorFilter={authorFilter}
          onToggleAuthorFilter={onToggleAuthorFilter}
          guestColors={guestColors}
        />
      )}
    </div>
  );
}

function DatabaseTemplateEditor({
  draft,
  members,
  onChange,
  onSave,
  onCancel,
}: {
  draft: TemplateDraft;
  members: TeamMemberDTO[];
  onChange: (draft: TemplateDraft) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div className="db-template-editor">
      <div className="db-template-editor__title">{draft.id ? "템플릿 편집" : "새 템플릿"}</div>
      <label>
        템플릿 이름
        <input value={draft.name} onChange={(e) => onChange({ ...draft, name: e.target.value })} placeholder="예: 버그 리포트" />
      </label>
      <label>
        새 페이지 제목
        <input value={draft.title} onChange={(e) => onChange({ ...draft, title: e.target.value })} placeholder="예: 새 버그" />
      </label>
      <div className="db-template-editor__row">
        <label>
          기본 상태
          <select value={draft.status} onChange={(e) => onChange({ ...draft, status: e.target.value as HandoffStatus })}>
            {STATUS_ORDER.map((status) => (
              <option key={status} value={status}>
                {STATUS_LABELS[status]}
              </option>
            ))}
          </select>
        </label>
        <label>
          기본 담당자
          <select value={draft.assigneeId} onChange={(e) => onChange({ ...draft, assigneeId: e.target.value })}>
            <option value="">미지정</option>
            {members.map((member) => (
              <option key={member.id} value={member.id}>
                {member.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          기본 마감일
          <input type="date" value={draft.dueDate} onChange={(e) => onChange({ ...draft, dueDate: e.target.value })} />
        </label>
      </div>
      <label>
        미리 채울 본문
        <textarea rows={5} value={draft.body} onChange={(e) => onChange({ ...draft, body: e.target.value })} placeholder="새 페이지에 들어갈 안내문이나 체크 내용을 입력하세요." />
      </label>
      <div className="db-template-editor__actions">
        <button type="button" onClick={onCancel}>취소</button>
        <button type="button" data-save-shortcut="save" className="db-template-editor__save" onClick={onSave}>저장</button>
      </div>
    </div>
  );
}

function DatabaseViewEditPanel({
  view,
  properties,
  filter,
  sort,
  groupBy,
  members,
  pages,
  sourcePageId,
  currentPageId,
  categories,
  onChange,
  onClose,
}: {
  view: DatabaseViewType;
  properties: DatabaseViewProperty[];
  filter: DatabaseViewFilter | null;
  sort: DatabaseViewSort | null;
  groupBy: DatabaseViewGroupBy;
  members: TeamMemberDTO[];
  pages: PageSummaryDTO[];
  sourcePageId: string;
  currentPageId: string;
  // Only used to render the category filter's options when view === "calendar"
  // — calendar schedules use Wegoinn DB's category list, other views keep
  // the fixed PAGE_CATEGORIES set.
  categories: PageCategoryDTO[];
  onChange: (patch: Partial<DbViewBlock>) => void;
  onClose: () => void;
}) {
  const toggleProperty = (p: DatabaseViewProperty) => {
    const next = properties.includes(p) ? properties.filter((x) => x !== p) : [...properties, p];
    onChange({ properties: next });
  };

  return (
    <div className="db-view-menu db-view-menu--edit">
      <div className="db-view-menu__section-title">데이터 소스</div>
      <select
        value={sourcePageId}
        onChange={(e) => onChange({ sourcePageId: e.target.value === currentPageId ? undefined : e.target.value })}
      >
        <option value={currentPageId}>현재 페이지의 하위 페이지</option>
        {pages
          .filter((p) => !p.isDeleted && p.id !== currentPageId)
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
      </select>

      <div className="db-view-menu__section-title">속성</div>
      {(Object.keys(PROPERTY_LABELS) as DatabaseViewProperty[]).map((p) => (
        <label key={p} className="db-view-menu__checkbox">
          <input type="checkbox" checked={properties.includes(p)} onChange={() => toggleProperty(p)} />
          {PROPERTY_LABELS[p]}
        </label>
      ))}

      <div className="db-view-menu__section-title">필터</div>
      <div className="db-view-menu__row">
        <select
          value={filter?.field ?? ""}
          onChange={(e) => {
            const field = e.target.value as DatabaseViewProperty | "";
            onChange({ filter: field ? { field, op: "eq", value: "" } : null });
          }}
        >
          <option value="">필터 없음</option>
          <option value="status">상태</option>
          <option value="assigneeId">담당자</option>
          <option value="dueDate">마감일</option>
          <option value="category">카테고리</option>
          <option value="description">설명</option>
          <option value="tags">태그</option>
        </select>
        {filter && (
          <select value={filter.op} onChange={(e) => onChange({ filter: { ...filter, op: e.target.value as DatabaseViewFilter["op"] } })}>
            <option value="eq">이다</option>
            <option value="neq">아니다</option>
            <option value="contains">포함</option>
            <option value="notContains">포함하지 않음</option>
            <option value="isEmpty">비어있음</option>
            <option value="isNotEmpty">비어있지 않음</option>
          </select>
        )}
        {filter && ["eq", "neq", "contains", "notContains"].includes(filter.op) ? (
          filter.field === "status" ? (
            <select value={filter.value ?? ""} onChange={(e) => onChange({ filter: { ...filter, value: e.target.value } })}>
              {STATUS_ORDER.map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          ) : filter.field === "category" ? (
            <select value={filter.value ?? ""} onChange={(e) => onChange({ filter: { ...filter, value: e.target.value } })}>
              <option value="">카테고리 없음</option>
              {view === "calendar"
                ? categories.map((category) => <option key={category.key} value={category.key}>{category.label}</option>)
                : PAGE_CATEGORIES.map((category) => <option key={category} value={category}>{CATEGORY_LABELS[category]}</option>)}
            </select>
          ) : filter.field === "assigneeId" ? (
            <select value={filter.value ?? ""} onChange={(e) => onChange({ filter: { ...filter, value: e.target.value } })}>
              <option value="">미지정</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          ) : (
            <input type="date" value={filter.value ?? ""} onChange={(e) => onChange({ filter: { ...filter, value: e.target.value } })} />
          )
        ) : null}
      </div>

      <div className="db-view-menu__section-title">정렬</div>
      <div className="db-view-menu__row">
        <select
          value={sort?.field ?? ""}
          onChange={(e) => {
            const field = e.target.value as DatabaseViewSort["field"] | "";
            onChange({ sort: field ? { field, direction: sort?.direction ?? "asc" } : null });
          }}
        >
          <option value="">정렬 없음</option>
          <option value="title">이름</option>
          <option value="status">상태</option>
          <option value="category">카테고리</option>
          <option value="description">설명</option>
          <option value="tags">태그</option>
          <option value="dueDate">마감일</option>
          <option value="updatedAt">최근 수정</option>
        </select>
        {sort && (
          <select value={sort.direction} onChange={(e) => onChange({ sort: { ...sort, direction: e.target.value as "asc" | "desc" } })}>
            <option value="asc">오름차순</option>
            <option value="desc">내림차순</option>
          </select>
        )}
      </div>

      {view === "board" && (
        <>
          <div className="db-view-menu__section-title">그룹</div>
          <select value={groupBy} onChange={(e) => onChange({ groupBy: e.target.value as DatabaseViewGroupBy })}>
            <option value="status">상태</option>
            <option value="category">카테고리</option>
            <option value="assigneeId">담당자</option>
            <option value="none">없음</option>
          </select>
        </>
      )}

      <button type="button" className="db-view-menu__close" onClick={onClose}>
        닫기
      </button>
    </div>
  );
}

function EditableTextCell({
  value,
  placeholder,
  disabled,
  onCommit,
}: {
  value: string;
  placeholder: string;
  disabled: boolean;
  onCommit: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);

  const commit = () => {
    if (draft !== value) onCommit(draft);
  };

  return (
    <input
      type="text"
      value={draft}
      disabled={disabled}
      placeholder={placeholder}
      onChange={(event) => setDraft(event.target.value)}
      data-save-on-blur
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") {
          setDraft(value);
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function TableView({
  children,
  members,
  properties,
  subItemCounts,
  editable,
  onOpenPage,
  patch,
}: {
  children: PageSummaryDTO[];
  members: TeamMemberDTO[];
  properties: DatabaseViewProperty[];
  subItemCounts: Map<string, number>;
  editable: boolean;
  onOpenPage: (id: string) => void;
  patch: (child: PageSummaryDTO, fields: PatchFields) => void;
}) {
  return (
    <table className="db-table">
      <thead>
        <tr>
          <th>제목</th>
          {properties.includes("category") && <th>카테고리</th>}
          {properties.includes("description") && <th>설명</th>}
          {properties.includes("tags") && <th>태그</th>}
          {properties.includes("status") && <th>상태</th>}
          {properties.includes("assigneeId") && <th>담당자</th>}
          {properties.includes("dueDate") && <th>마감일</th>}
          {properties.includes("overdue") && <th>기한 지남</th>}
          {properties.includes("daysRemaining") && <th>남은 일수</th>}
          {properties.includes("subItems") && <th>하위 항목</th>}
          {properties.includes("updatedAt") && <th>최근 수정</th>}
        </tr>
      </thead>
      <tbody>
        {children.map((c) => (
          <tr key={c.id}>
            <td>
              <button type="button" className="db-table__title" onClick={() => onOpenPage(c.id)}>
                {c.title}
              </button>
            </td>
            {properties.includes("category") && (
              <td>
                <select value={c.category ?? ""} disabled={!editable} onChange={(e) => patch(c, { category: (e.target.value || null) as PageCategory | null })}>
                  <option value="">카테고리 없음</option>
                  {PAGE_CATEGORIES.map((category) => <option key={category} value={category}>{CATEGORY_LABELS[category]}</option>)}
                </select>
              </td>
            )}
            {properties.includes("description") && (
              <td>
                <EditableTextCell
                  value={c.description ?? ""}
                  disabled={!editable}
                  placeholder="설명"
                  onCommit={(value) => patch(c, { description: value || null })}
                />
              </td>
            )}
            {properties.includes("tags") && (
              <td>
                <EditableTextCell
                  value={c.tags.join(", ")}
                  disabled={!editable}
                  placeholder="쉼표로 태그 구분"
                  onCommit={(value) => patch(c, { tags: value.split(",").map((tag) => tag.trim()).filter(Boolean) })}
                />
              </td>
            )}
            {properties.includes("status") && (
              <td>
                <select value={c.status} disabled={!editable} onChange={(e) => patch(c, { status: e.target.value as HandoffStatus })}>
                  {STATUS_ORDER.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABELS[s]}
                    </option>
                  ))}
                </select>
              </td>
            )}
            {properties.includes("assigneeId") && (
              <td>
                <select value={c.assigneeId ?? ""} disabled={!editable} onChange={(e) => patch(c, { assigneeId: e.target.value || null })}>
                  <option value="">미지정</option>
                  {members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </td>
            )}
            {properties.includes("dueDate") && (
              <td>
                <input type="date" value={c.dueDate ?? ""} disabled={!editable} onChange={(e) => patch(c, { dueDate: e.target.value || null })} />
              </td>
            )}
            {properties.includes("overdue") && <td><FormulaValue page={c} property="overdue" /></td>}
            {properties.includes("daysRemaining") && <td><FormulaValue page={c} property="daysRemaining" /></td>}
            {properties.includes("subItems") && <td><FormulaValue page={c} property="subItems" subItemCount={subItemCounts.get(c.id) ?? 0} /></td>}
            {properties.includes("updatedAt") && <td>{new Date(c.updatedAt).toLocaleDateString("ko-KR")}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function BoardCard({
  c,
  members,
  editable,
  onOpenPage,
  patch,
}: {
  c: PageSummaryDTO;
  members: TeamMemberDTO[];
  editable: boolean;
  onOpenPage: (id: string) => void;
  patch: (child: PageSummaryDTO, fields: PatchFields) => void;
}) {
  return (
    <div
      className="db-board__card"
      draggable={editable}
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "move";
        event.dataTransfer.setData("application/x-team-note-db-page", c.id);
      }}
    >
      <button type="button" className="db-board__card-title" onClick={() => onOpenPage(c.id)}>
        {c.title}
      </button>
      <div className="db-board__card-meta">
        <StatusBadge status={c.status} onCycle={editable ? () => patch(c, { status: nextStatus(c.status) }) : undefined} />
        {c.assigneeId && <span className="db-board__card-assignee">{memberName(members, c.assigneeId)}</span>}
      </div>
    </div>
  );
}

function BoardView({
  children,
  members,
  groupBy,
  editable,
  onOpenPage,
  patch,
}: {
  children: PageSummaryDTO[];
  members: TeamMemberDTO[];
  groupBy: DatabaseViewGroupBy;
  editable: boolean;
  onOpenPage: (id: string) => void;
  patch: (child: PageSummaryDTO, fields: PatchFields) => void;
}) {
  const dropPage = (event: React.DragEvent, fields: PatchFields) => {
    event.preventDefault();
    const id = event.dataTransfer.getData("application/x-team-note-db-page");
    const child = children.find((candidate) => candidate.id === id);
    if (child) patch(child, fields);
  };

  if (groupBy === "none") {
    return (
      <div className="db-board">
        <div className="db-board__col">
          <div className="db-board__col-title">전체</div>
          {children.map((c) => (
            <BoardCard key={c.id} c={c} members={members} editable={editable} onOpenPage={onOpenPage} patch={patch} />
          ))}
        </div>
      </div>
    );
  }

  if (groupBy === "assigneeId") {
    const groups = [...members.map((m) => ({ key: m.id, label: m.name })), { key: "", label: "미지정" }];
    return (
      <div className="db-board">
        {groups.map((g) => (
          <div
            key={g.key || "unassigned"}
            className="db-board__col"
            onDragOver={(event) => {
              if (editable) event.preventDefault();
            }}
            onDrop={(event) => dropPage(event, { assigneeId: g.key || null })}
          >
            <div className="db-board__col-title">{g.label}</div>
            {children
              .filter((c) => (c.assigneeId ?? "") === g.key)
              .map((c) => (
                <BoardCard key={c.id} c={c} members={members} editable={editable} onOpenPage={onOpenPage} patch={patch} />
              ))}
          </div>
        ))}
      </div>
    );
  }

  if (groupBy === "category") {
    const groups = [
      ...PAGE_CATEGORIES.map((category) => ({ key: category, label: CATEGORY_LABELS[category] })),
      { key: "", label: UNCATEGORIZED_LABEL },
    ];
    return (
      <div className="db-board">
        {groups.map((group) => (
          <div
            key={group.key || "uncategorized"}
            className="db-board__col"
            onDragOver={(event) => {
              if (editable) event.preventDefault();
            }}
            onDrop={(event) => dropPage(event, { category: (group.key || null) as PageCategory | null })}
          >
            <div className="db-board__col-title">{group.label}</div>
            {children
              .filter((child) => (child.category ?? "") === group.key)
              .map((child) => (
                <BoardCard key={child.id} c={child} members={members} editable={editable} onOpenPage={onOpenPage} patch={patch} />
              ))}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="db-board">
      {STATUS_ORDER.map((s) => (
        <div
          key={s}
          className="db-board__col"
          onDragOver={(event) => {
            if (editable) event.preventDefault();
          }}
          onDrop={(event) => dropPage(event, { status: s })}
        >
          <div className="db-board__col-title">{STATUS_LABELS[s]}</div>
          {children
            .filter((c) => c.status === s)
            .map((c) => (
              <BoardCard key={c.id} c={c} members={members} editable={editable} onOpenPage={onOpenPage} patch={patch} />
            ))}
        </div>
      ))}
    </div>
  );
}

function GalleryView({
  children,
  members,
  properties,
  subItemCounts,
  onOpenPage,
}: {
  children: PageSummaryDTO[];
  members: TeamMemberDTO[];
  properties: DatabaseViewProperty[];
  subItemCounts: Map<string, number>;
  onOpenPage: (id: string) => void;
}) {
  return (
    <div className="db-gallery">
      {children.map((c) => (
        <button key={c.id} type="button" className="db-gallery__card" onClick={() => onOpenPage(c.id)}>
          <div className="db-gallery__title">{c.title}</div>
          {properties.includes("category") && c.category && <span>{CATEGORY_LABELS[c.category]}</span>}
          {properties.includes("description") && c.description && <span>{c.description}</span>}
          {properties.includes("tags") && c.tags.length > 0 && <span>{c.tags.join(" · ")}</span>}
          {properties.includes("status") && <StatusBadge status={c.status} />}
          {properties.includes("assigneeId") && c.assigneeId && <span className="db-list__assignee">{memberName(members, c.assigneeId)}</span>}
          {properties.includes("dueDate") && c.dueDate && <span className="db-list__due">{c.dueDate}</span>}
          {properties.includes("overdue") && <FormulaValue page={c} property="overdue" />}
          {properties.includes("daysRemaining") && <FormulaValue page={c} property="daysRemaining" />}
          {properties.includes("subItems") && <FormulaValue page={c} property="subItems" subItemCount={subItemCounts.get(c.id) ?? 0} />}
          {properties.includes("updatedAt") && <span>{new Date(c.updatedAt).toLocaleDateString("ko-KR")}</span>}
        </button>
      ))}
    </div>
  );
}

function ListView({
  children,
  members,
  properties,
  subItemCounts,
  onOpenPage,
}: {
  children: PageSummaryDTO[];
  members: TeamMemberDTO[];
  properties: DatabaseViewProperty[];
  subItemCounts: Map<string, number>;
  onOpenPage: (id: string) => void;
}) {
  return (
    <div className="db-list">
      {children.map((c) => (
        <div key={c.id} className="db-list__row" onClick={() => onOpenPage(c.id)}>
          <span className="db-list__title">{c.title}</span>
          {properties.includes("category") && c.category && <span>{CATEGORY_LABELS[c.category]}</span>}
          {properties.includes("description") && c.description && <span>{c.description}</span>}
          {properties.includes("tags") && c.tags.length > 0 && <span>{c.tags.join(" · ")}</span>}
          {properties.includes("status") && <StatusBadge status={c.status} />}
          {properties.includes("assigneeId") && c.assigneeId && <span className="db-list__assignee">{memberName(members, c.assigneeId)}</span>}
          {properties.includes("dueDate") && c.dueDate && <span className="db-list__due">{c.dueDate}</span>}
          {properties.includes("overdue") && <FormulaValue page={c} property="overdue" />}
          {properties.includes("daysRemaining") && <FormulaValue page={c} property="daysRemaining" />}
          {properties.includes("subItems") && <FormulaValue page={c} property="subItems" subItemCount={subItemCounts.get(c.id) ?? 0} />}
          {properties.includes("updatedAt") && <span>{new Date(c.updatedAt).toLocaleDateString("ko-KR")}</span>}
        </div>
      ))}
    </div>
  );
}

function TimelineView({ items, onOpenPage }: { items: PageSummaryDTO[]; onOpenPage: (id: string) => void }) {
  const dated = [...items]
    .filter((item) => item.dueDate)
    .sort((a, b) => (a.dueDate ?? "").localeCompare(b.dueDate ?? ""));
  const undated = items.filter((item) => !item.dueDate);

  return (
    <div className="db-timeline">
      {dated.map((item) => (
        <button key={item.id} type="button" className="db-timeline__row" onClick={() => onOpenPage(item.id)}>
          <span className="db-timeline__date">{item.dueDate}</span>
          <span className="db-timeline__line"><span /></span>
          <span className="db-timeline__title">{item.title}</span>
        </button>
      ))}
      {undated.length > 0 && (
        <div className="db-timeline__undated">
          <strong>날짜 없음</strong>
          {undated.map((item) => (
            <button key={item.id} type="button" onClick={() => onOpenPage(item.id)}>{item.title}</button>
          ))}
        </div>
      )}
    </div>
  );
}

function SummaryChartView({ items }: { items: PageSummaryDTO[] }) {
  const groups = [
    ...PAGE_CATEGORIES.map((category) => ({
      key: category,
      label: CATEGORY_LABELS[category],
      value: items.filter((item) => item.category === category).length,
    })),
    {
      key: "uncategorized",
      label: UNCATEGORIZED_LABEL,
      value: items.filter((item) => !item.category).length,
    },
  ];
  const max = Math.max(1, ...groups.map((group) => group.value));

  return (
    <div className="db-summary-chart" aria-label="카테고리별 페이지 수">
      {groups.map((group) => (
        <div key={group.key} className="db-summary-chart__row">
          <span>{group.label}</span>
          <div><i style={{ width: `${(group.value / max) * 100}%` }} /></div>
          <strong>{group.value}</strong>
        </div>
      ))}
    </div>
  );
}

const MIN_CALENDAR_WIDTH = 320;
const CALENDAR_POSITION_KEY_PREFIX = "th_calendar_panel_position_";
const CALENDAR_COLLAPSED_KEY_PREFIX = "th_calendar_panel_collapsed_";

interface CalendarPanelPosition {
  x: number;
  y: number;
}

function loadCalendarPanelPosition(blockId: string): CalendarPanelPosition | null {
  try {
    const parsed = JSON.parse(localStorage.getItem(CALENDAR_POSITION_KEY_PREFIX + blockId) ?? "") as CalendarPanelPosition;
    if (Number.isFinite(parsed.x) && Number.isFinite(parsed.y)) return parsed;
  } catch {
    // No saved position yet — fall back to the default.
  }
  return null;
}

type CalendarContextMenuState =
  | { type: "date"; date: string; x: number; y: number }
  | { type: "schedule"; item: PageSummaryDTO; x: number; y: number };

function CalendarGrid({
  blockId,
  items,
  members,
  currentUser,
  onRequestView,
  editable,
  size,
  onResize,
  width,
  onResizeWidth,
  onCreateOnDate,
  onRequestCreate,
  onRequestEdit,
  onDeleteSchedule,
  presentAuthors,
  authorFilter,
  onToggleAuthorFilter,
  guestColors,
}: {
  blockId: string;
  items: PageSummaryDTO[];
  members: TeamMemberDTO[];
  currentUser: UserDTO | null;
  /** Clicking a schedule bar: same form as "일정 추가", editable for the author/admin, read-only otherwise. */
  onRequestView: (item: PageSummaryDTO) => void;
  editable: boolean;
  size: number;
  onResize: (size: number) => void;
  width: number;
  onResizeWidth: (width: number) => void;
  onCreateOnDate?: (date: string, anchorLeft?: number) => void;
  onRequestCreate?: (start: string, end: string) => void;
  onRequestEdit?: (item: PageSummaryDTO) => void;
  onDeleteSchedule: (id: string) => Promise<void>;
  presentAuthors: string[];
  authorFilter: string | null;
  onToggleAuthorFilter: (authorId: string) => void;
  guestColors: Record<string, string>;
}) {
  const [panelPosition, setPanelPosition] = useState<CalendarPanelPosition>(
    () => loadCalendarPanelPosition(blockId) ?? { x: 320, y: 96 },
  );
  const [collapsed, setCollapsed] = useState(
    () => localStorage.getItem(CALENDAR_COLLAPSED_KEY_PREFIX + blockId) === "1",
  );
  const toggleCollapsed = () => {
    setCollapsed((current) => {
      const next = !current;
      localStorage.setItem(CALENDAR_COLLAPSED_KEY_PREFIX + blockId, next ? "1" : "0");
      return next;
    });
  };
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return { year: d.getFullYear(), month: d.getMonth() };
  });

  const frameRef = useRef<HTMLDivElement | null>(null);

  const [contextMenuState, setContextMenuState] = useState<CalendarContextMenuState | null>(null);
  const [menuPos, setMenuPos] = useState<{ x: number; y: number } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<PageSummaryDTO | null>(null);
  const [isDeleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  // Live highlight while a date-range drag is in progress. Kept separate
  // from the finalized range the parent DatabaseView uses to open the
  // create modal, so an in-progress drag can never leak a stale value into
  // it — it always resets to null the moment the pointer is released.
  const [dragRange, setDragRange] = useState<{ start: string; end: string } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  // Month navigation should never leave a stale context menu on screen.
  useEffect(() => {
    setContextMenuState(null);
  }, [cursor]);

  useEffect(() => {
    setMenuPos(contextMenuState ? { x: contextMenuState.x, y: contextMenuState.y } : null);
  }, [contextMenuState]);

  // Keep the menu on screen: after it mounts at the raw click position,
  // nudge it back inside the viewport if it would overflow right/bottom,
  // then focus its first item once the position has settled.
  useEffect(() => {
    if (!menuPos || !contextMenuRef.current) return;
    const rect = contextMenuRef.current.getBoundingClientRect();
    let { x, y } = menuPos;
    let changed = false;
    if (rect.right > window.innerWidth - 8) {
      x = Math.max(8, window.innerWidth - rect.width - 8);
      changed = true;
    }
    if (rect.bottom > window.innerHeight - 8) {
      y = Math.max(8, window.innerHeight - rect.height - 8);
      changed = true;
    }
    if (changed) setMenuPos({ x, y });
    else contextMenuRef.current?.querySelector<HTMLButtonElement>('[role="menuitem"]')?.focus();
  }, [menuPos]);

  useEffect(() => {
    if (!contextMenuState) return;
    const onMouseDown = (e: MouseEvent) => {
      if (contextMenuRef.current && !contextMenuRef.current.contains(e.target as Node)) {
        setContextMenuState(null);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setContextMenuState(null);
    };
    const onScroll = () => setContextMenuState(null);
    document.addEventListener("mousedown", onMouseDown);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [contextMenuState]);

  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const menuItems = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'));
    const idx = menuItems.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "ArrowDown" ? (idx + 1) % menuItems.length : (idx - 1 + menuItems.length) % menuItems.length;
    menuItems[next]?.focus();
  };

  const dateKeyAt = (x: number, y: number): string | null => {
    const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-date-key]");
    return cell?.dataset.dateKey || null;
  };

  const LONG_PRESS_MS = 550;
  const LONG_PRESS_MOVE_TOLERANCE = 10;

  // Unifies click-vs-drag detection: releasing on the same cell you pressed
  // down on is treated as a plain click (existing quick-create behavior);
  // releasing on a different cell opens the range-selection create modal.
  // On touch/pen (no real right-click available), holding still for
  // LONG_PRESS_MS opens the same date context menu a desktop right-click
  // would, instead of starting a drag.
  const onCellPointerDown = (e: React.PointerEvent, dateKey: string) => {
    if (e.button !== 0 || !editable) return;
    e.preventDefault();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    let longPressFired = false;
    const longPressTimer =
      e.pointerType !== "mouse"
        ? window.setTimeout(() => {
            longPressFired = true;
            window.removeEventListener("pointermove", onMove);
            window.removeEventListener("pointerup", onUp);
            setDragRange(null);
            setContextMenuState({ type: "date", date: dateKey, x: startX, y: startY });
          }, LONG_PRESS_MS)
        : null;
    setDragRange({ start: dateKey, end: dateKey });
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      if (longPressTimer !== null && Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) > LONG_PRESS_MOVE_TOLERANCE) {
        window.clearTimeout(longPressTimer);
      }
      const hovered = dateKeyAt(moveEvent.clientX, moveEvent.clientY);
      if (!hovered) return;
      const [start, end] = dateKey <= hovered ? [dateKey, hovered] : [hovered, dateKey];
      setDragRange({ start, end });
    };
    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      if (longPressTimer !== null) window.clearTimeout(longPressTimer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      if (longPressFired) return; // the long-press timer already opened the menu
      setDragRange(null);
      const hovered = dateKeyAt(upEvent.clientX, upEvent.clientY) ?? dateKey;
      if (hovered === dateKey) {
        onCreateOnDate?.(dateKey, frameRef.current?.getBoundingClientRect().right);
      } else {
        const [start, end] = dateKey <= hovered ? [dateKey, hovered] : [hovered, dateKey];
        onRequestCreate?.(start, end);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const onCellContextMenu = (e: React.MouseEvent, dateKey: string) => {
    if (!editable) return;
    e.preventDefault();
    setContextMenuState({ type: "date", date: dateKey, x: e.clientX, y: e.clientY });
  };

  const onBarContextMenu = (e: React.MouseEvent, item: PageSummaryDTO) => {
    e.preventDefault();
    e.stopPropagation();
    setContextMenuState({ type: "schedule", item, x: e.clientX, y: e.clientY });
  };

  // Long-press equivalent of onBarContextMenu for touch/pen, where there is
  // no right-click. suppressNextBarClickRef stops the click that mobile
  // browsers still fire on pointerup from immediately opening the peek
  // panel right after the long-press menu appears.
  const suppressNextBarClickRef = useRef<string | null>(null);

  const onBarPointerDown = (e: React.PointerEvent, item: PageSummaryDTO) => {
    if (e.button !== 0 || e.pointerType === "mouse") return;
    e.stopPropagation();
    const pointerId = e.pointerId;
    const startX = e.clientX;
    const startY = e.clientY;
    const timer = window.setTimeout(() => {
      suppressNextBarClickRef.current = item.id;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setContextMenuState({ type: "schedule", item, x: startX, y: startY });
    }, LONG_PRESS_MS);
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) > LONG_PRESS_MOVE_TOLERANCE) {
        window.clearTimeout(timer);
      }
    };
    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== pointerId) return;
      window.clearTimeout(timer);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const resizing = useRef<{ pointerId: number } | null>(null);
  const dragStart = useRef({ y: 0, size });

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    dragStart.current = { y: e.clientY, size };
    resizing.current = { pointerId: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const stopResize = (e: React.PointerEvent<HTMLDivElement>) => {
    if (resizing.current?.pointerId !== e.pointerId) return;
    resizing.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  const doResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const current = resizing.current;
    if (!current || current.pointerId !== e.pointerId) return;
    if ((e.buttons & 1) === 0) {
      stopResize(e);
      return;
    }
    const delta = e.clientY - dragStart.current.y;
    onResize(Math.min(240, Math.max(48, Math.round(dragStart.current.size + delta))));
  };

  const resizingWidth = useRef<{ side: "left" | "right"; pointerId: number } | null>(null);
  const dragWidthStart = useRef({ x: 0, left: 0, right: 0 });

  const startWidthResize = (e: React.PointerEvent<HTMLSpanElement>, side: "left" | "right") => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const rect = frameRef.current?.getBoundingClientRect();
    dragWidthStart.current = { x: e.clientX, left: rect?.left ?? 0, right: rect?.right ?? 0 };
    resizingWidth.current = { side, pointerId: e.pointerId };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const stopWidthResize = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (resizingWidth.current?.pointerId !== e.pointerId) return;
    const wasLeft = resizingWidth.current.side === "left";
    resizingWidth.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (wasLeft) {
      try {
        localStorage.setItem(CALENDAR_POSITION_KEY_PREFIX + blockId, JSON.stringify(panelPosition));
      } catch {
        // Ignore storage failures (e.g. private browsing quota).
      }
    }
  };

  // The calendar floats freely (position: fixed), so its width can grow up
  // to the viewport edges instead of being capped at the page's reading
  // width. The right handle only changes width (left edge stays put); the
  // left handle changes width *and* the panel's x position together, so the
  // left edge actually moves instead of only the right edge growing.
  const doWidthResize = (e: React.PointerEvent<HTMLSpanElement>) => {
    const current = resizingWidth.current;
    if (!current || current.pointerId !== e.pointerId) return;
    if ((e.buttons & 1) === 0) {
      stopWidthResize(e);
      return;
    }
    const minLeftBound = 8;
    const maxRightBound = window.innerWidth - 8;
    const deltaPx = e.clientX - dragWidthStart.current.x;
    const start = dragWidthStart.current;

    if (current.side === "right") {
      const newRight = Math.min(Math.max(start.right + deltaPx, start.left + MIN_CALENDAR_WIDTH), maxRightBound);
      onResizeWidth(Math.round(newRight - start.left));
    } else {
      const newLeft = Math.max(Math.min(start.left + deltaPx, start.right - MIN_CALENDAR_WIDTH), minLeftBound);
      onResizeWidth(Math.round(start.right - newLeft));
      setPanelPosition((prev) => ({ ...prev, x: Math.round(newLeft) }));
    }
  };

  const clampPanelPosition = useCallback(
    (position: CalendarPanelPosition): CalendarPanelPosition => {
      const panel = frameRef.current;
      const panelWidth = panel?.offsetWidth ?? (width >= MIN_CALENDAR_WIDTH ? width : MIN_CALENDAR_WIDTH);
      const panelHeight = panel?.offsetHeight ?? 400;
      return {
        x: Math.max(0, Math.min(position.x, Math.max(0, window.innerWidth - Math.min(panelWidth, window.innerWidth)))),
        y: Math.max(0, Math.min(position.y, Math.max(0, window.innerHeight - Math.min(44, panelHeight)))),
      };
    },
    [width],
  );

  const startPanelDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    const startX = e.clientX;
    const startY = e.clientY;
    const startPosition = panelPosition;
    const onMove = (moveEvent: PointerEvent) => {
      setPanelPosition(
        clampPanelPosition({
          x: Math.round(startPosition.x + moveEvent.clientX - startX),
          y: Math.round(startPosition.y + moveEvent.clientY - startY),
        }),
      );
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setPanelPosition((current) => {
        try {
          localStorage.setItem(CALENDAR_POSITION_KEY_PREFIX + blockId, JSON.stringify(current));
        } catch {
          // Ignore storage failures (e.g. private browsing quota).
        }
        return current;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  useEffect(() => {
    const keepPanelOnScreen = () => setPanelPosition((current) => clampPanelPosition(current));
    window.addEventListener("resize", keepPanelOnScreen);
    return () => window.removeEventListener("resize", keepPanelOnScreen);
  }, [clampPanelPosition]);

  // Every dueDate-bearing item becomes a range (endDate falls back to
  // dueDate for single-day / legacy items with no endDate yet), so bars and
  // the old single-day chips render through one unified code path.
  const scheduleItems = useMemo(
    () =>
      items
        .filter((i): i is PageSummaryDTO & { dueDate: string } => !!i.dueDate)
        .map((i) => ({ ...i, startDate: i.dueDate, endDate: i.endDate && i.endDate >= i.dueDate ? i.endDate : i.dueDate })),
    [items],
  );

  const legendEntries = useMemo(
    () => presentAuthors.map((name) => colorForAuthorName(name, guestColors)),
    [presentAuthors, guestColors],
  );

  const pad = (n: number) => String(n).padStart(2, "0");
  const firstOfMonth = new Date(cursor.year, cursor.month, 1);
  const startWeekday = firstOfMonth.getDay();
  const daysInMonth = new Date(cursor.year, cursor.month + 1, 0).getDate();
  const cells: (number | null)[] = [...Array(startWeekday).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  while (cells.length % 7 !== 0) cells.push(null);
  const weeks: (number | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));

  const dateKeyOf = (day: number | null) => (day ? `${cursor.year}-${pad(cursor.month + 1)}-${pad(day)}` : null);
  const LANE_HEIGHT = 20;

  return (
    <div
      className="db-calendar"
      ref={frameRef}
      style={{
        left: panelPosition.x,
        top: panelPosition.y,
        ...(width >= MIN_CALENDAR_WIDTH ? { width: `${width}px` } : undefined),
      }}
    >
      <div className="db-calendar__nav" onPointerDown={startPanelDrag} title="드래그해서 캘린더 이동">
        <button type="button" onClick={() => setCursor((c) => (c.month === 0 ? { year: c.year - 1, month: 11 } : { year: c.year, month: c.month - 1 }))}>
          ‹
        </button>
        <span>
          {cursor.year}년 {cursor.month + 1}월
        </span>
        <button type="button" onClick={() => setCursor((c) => (c.month === 11 ? { year: c.year + 1, month: 0 } : { year: c.year, month: c.month + 1 }))}>
          ›
        </button>
        <button
          type="button"
          className="db-calendar__collapse"
          onClick={toggleCollapsed}
          aria-label={collapsed ? "캘린더 펼치기" : "캘린더 접기"}
          title={collapsed ? "펼치기" : "접기"}
        >
          {collapsed ? "+" : "−"}
        </button>
      </div>

      {!collapsed && legendEntries.length > 0 && (
        <div className="db-calendar__legend" role="list" aria-label="작성자별 일정 색상 범례">
          {legendEntries.map((entry) => {
            const active = authorFilter === entry.key;
            return (
              <button
                key={entry.key}
                type="button"
                role="listitem"
                className={`db-calendar__legend-item${active ? " db-calendar__legend-item--active" : ""}`}
                onClick={() => onToggleAuthorFilter(entry.key)}
                title={`${entry.label}님 일정만 보기 (다시 누르면 해제)`}
                aria-pressed={active}
              >
                <span className="db-calendar__legend-dot" style={{ background: entry.background }} aria-hidden="true" />
                {entry.label}
              </button>
            );
          })}
        </div>
      )}

      {!collapsed && (
      <div
        className={`db-calendar__weeks${dragRange ? " db-calendar__weeks--dragging" : ""}`}
        style={{ "--db-calendar-cell-size": `${size}px` } as React.CSSProperties}
      >
        <div className="db-calendar__weekday-row">
          {WEEKDAY_LABELS.map((d, wi) => (
            <div key={d} className={`db-calendar__weekday${wi === 0 || wi === 6 ? " db-calendar__weekday--weekend" : ""}`}>
              {d}
            </div>
          ))}
        </div>
        {weeks.map((week, wi) => {
          const weekDateKeys = week.map(dateKeyOf);
          const segments = layoutWeekSegments(weekDateKeys, scheduleItems);
          const maxLane = segments.reduce((m, s) => Math.max(m, s.lane), -1) + 1;
          return (
            <div key={wi} className="db-calendar__week" style={{ minHeight: `calc(var(--db-calendar-cell-size) + ${maxLane * LANE_HEIGHT}px)` }}>
              <div className="db-calendar__week-cells">
                {week.map((day, di) => {
                  const dateKey = weekDateKeys[di];
                  const dragActive = !!(dragRange && dateKey && dateKey >= dragRange.start && dateKey <= dragRange.end);
                  return (
                    <div
                      key={di}
                      data-date-key={dateKey ?? undefined}
                      className={`db-calendar__cell${day ? "" : " db-calendar__cell--empty"}${day && editable ? " db-calendar__cell--clickable" : ""}${dragActive ? " db-calendar__cell--dragging" : ""}${di === 0 || di === 6 ? " db-calendar__cell--weekend" : ""}`}
                      role={day && editable ? "button" : undefined}
                      tabIndex={day && editable ? 0 : undefined}
                      onPointerDown={day && editable ? (e) => onCellPointerDown(e, dateKey!) : undefined}
                      onContextMenu={day && editable ? (e) => onCellContextMenu(e, dateKey!) : undefined}
                      onKeyDown={
                        day && editable
                          ? (e) => {
                              if (e.key === "Enter" || e.key === " ") onCreateOnDate?.(dateKey!, frameRef.current?.getBoundingClientRect().right);
                            }
                          : undefined
                      }
                    >
                      {day && <div className="db-calendar__day">{day}</div>}
                    </div>
                  );
                })}
              </div>
              <div className="db-calendar__week-bars">
                {segments.map((seg) => {
                  const color = getAuthorColor(seg.item, members, guestColors);
                  const tooltip = [
                    seg.item.title,
                    scheduleRangeLabel(seg.item.startDate, seg.item.endDate),
                    `작성자: ${color.label}`,
                    seg.item.description || null,
                  ]
                    .filter(Boolean)
                    .join("\n");
                  return (
                    <button
                      key={seg.item.id}
                      type="button"
                      className={`db-calendar__event${seg.continuesBefore ? " db-calendar__event--continues-before" : ""}${seg.continuesAfter ? " db-calendar__event--continues-after" : ""}`}
                      style={{
                        left: `${(seg.startCol / 7) * 100}%`,
                        width: `${(seg.span / 7) * 100}%`,
                        top: seg.lane * LANE_HEIGHT,
                        background: color.background,
                        color: color.text,
                      }}
                      title={tooltip}
                      onPointerDown={(e) => onBarPointerDown(e, seg.item)}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (suppressNextBarClickRef.current === seg.item.id) {
                          suppressNextBarClickRef.current = null;
                          return;
                        }
                        onRequestView(seg.item);
                      }}
                      onContextMenu={(e) => onBarContextMenu(e, seg.item)}
                    >
                      {seg.item.title}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      )}

      {!collapsed && editable && (
        <>
          <span
            className="db-calendar__width-handle db-calendar__width-handle--left"
            onPointerDown={(e) => startWidthResize(e, "left")}
            onPointerMove={doWidthResize}
            onPointerUp={stopWidthResize}
            onPointerCancel={stopWidthResize}
            onLostPointerCapture={() => {
              resizingWidth.current = null;
            }}
            title="캘린더 너비 조정"
          />
          <span
            className="db-calendar__width-handle db-calendar__width-handle--right"
            onPointerDown={(e) => startWidthResize(e, "right")}
            onPointerMove={doWidthResize}
            onPointerUp={stopWidthResize}
            onPointerCancel={stopWidthResize}
            onLostPointerCapture={() => {
              resizingWidth.current = null;
            }}
            title="캘린더 너비 조정"
          />
          <div
            className="db-calendar__resize-handle"
            onPointerDown={startResize}
            onPointerMove={doResize}
            onPointerUp={stopResize}
            onPointerCancel={stopResize}
            onLostPointerCapture={() => {
              resizing.current = null;
            }}
            title="캘린더 높이 조정"
          />
        </>
      )}

      {contextMenuState && menuPos && (
        <div
          ref={contextMenuRef}
          className="db-calendar__context-menu"
          role="menu"
          aria-label={contextMenuState.type === "date" ? "날짜 메뉴" : "일정 메뉴"}
          style={{ left: menuPos.x, top: menuPos.y }}
          onKeyDown={onMenuKeyDown}
        >
          {contextMenuState.type === "date" ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onRequestCreate?.(contextMenuState.date, contextMenuState.date);
                  setContextMenuState(null);
                }}
              >
                일정 추가
              </button>
              <button type="button" role="menuitem" onClick={() => setContextMenuState(null)}>
                메뉴 닫기
              </button>
            </>
          ) : (
            <>
              {canManageSchedule(contextMenuState.item, currentUser) && (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onRequestEdit?.(contextMenuState.item);
                      setContextMenuState(null);
                    }}
                  >
                    일정 수정
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setDeleteTarget(contextMenuState.item);
                      setDeleteConfirmOpen(true);
                      setContextMenuState(null);
                    }}
                  >
                    일정 삭제
                  </button>
                </>
              )}
              <button type="button" role="menuitem" onClick={() => setContextMenuState(null)}>
                메뉴 닫기
              </button>
            </>
          )}
        </div>
      )}

      {isDeleteConfirmOpen && deleteTarget && (
        <Modal
          title="일정 삭제"
          onClose={() => {
            setDeleteConfirmOpen(false);
            setDeleteTarget(null);
          }}
        >
          <div className="db-calendar__delete-confirm">
            <p>이 일정을 삭제하시겠습니까? 삭제된 일정은 휴지통으로 이동됩니다.</p>
            <div className="db-calendar__delete-confirm-actions">
              <button
                type="button"
                onClick={() => {
                  setDeleteConfirmOpen(false);
                  setDeleteTarget(null);
                }}
              >
                취소
              </button>
              <button
                type="button"
                className="db-calendar__delete-confirm-danger"
                onClick={async () => {
                  const target = deleteTarget;
                  setDeleteConfirmOpen(false);
                  setDeleteTarget(null);
                  if (target) await onDeleteSchedule(target.id);
                }}
              >
                삭제
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
