import { canNest, nestPageLink } from "./pageLinkMove";
import { withDate } from "./memo";
import { forwardRef, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import { clearTableCells, coversTable, overlaps, selectionRect, tableCellRange, type TableCellRange } from "./marqueeSelection";
import type { AttachmentDTO, PageBlock, PageCategoryDTO, PageContent, PageSummaryDTO, TeamMemberDTO } from "@shared/types";
import { ALLOWED_UPLOAD_EXTENSIONS } from "@shared/types";
import { Block, type HeadingRef } from "./Block";
import { caretPixelPosition, offsetAtEdgeLine } from "./caretPosition";
import { AttachmentPicker } from "./AttachmentPicker";
import { TEMPLATES, buildTemplateBlocks, type TemplateKey } from "./templates";
import { FORM_LIST, type FormKey } from "./forms";
import type { DatabaseViewType } from "./DatabaseView";
import { api, uploadAttachment } from "@/lib/api";
import { compressImageForUpload } from "@/lib/imageCompression";
import { htmlToBlocks } from "./notionPaste";
import { deleteInlineRange } from "./inlineMarkdown";
import { TABLE_PRESETS, type TablePresetKey } from "./tableDefaults";
import type { PresenceUser } from "@/hooks/usePresence";

// Must match the server's MAX_UPLOAD_MB (wrangler.toml) — otherwise the
// client can reject uploads the server would have happily accepted.
const MAX_UPLOAD_MB = Number((import.meta as any).env?.VITE_MAX_UPLOAD_MB ?? 100);
const INTERNAL_BLOCK_DRAG_TYPE = "application/x-team-note-block";

function extensionOf(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx === -1 ? "" : name.slice(idx + 1).toLowerCase();
}

function newBlockId(): string {
  return crypto.randomUUID();
}

const TYPABLE_BLOCK_TYPES = new Set<PageBlock["type"]>([
  "paragraph",
  "heading1",
  "heading2",
  "heading3",
  "bulleted_list_item",
  "numbered_list_item",
  "checklist_item",
]);

// File/image blocks aren't focusable text, so there's no "press Enter to add
// a line below" affordance on them. Insert an empty paragraph right after an
// upload (unless the next block already offers one) so there's always
// somewhere to click and type immediately below an attachment.
function withTrailingParagraph(blocks: PageBlock[], afterIndex: number): PageBlock[] {
  const next = blocks[afterIndex + 1];
  if (next && TYPABLE_BLOCK_TYPES.has(next.type)) return blocks;
  const copy = [...blocks];
  copy.splice(afterIndex + 1, 0, emptyBlockOfType("paragraph"));
  return copy;
}

function emptyBlockOfType(type: PageBlock["type"]): PageBlock {
  const id = newBlockId();
  switch (type) {
    case "checklist_item":
      return { id, type, text: "", checked: false };
    case "divider":
      return { id, type };
    case "toggle":
      return { id, type, text: "", body: "", expanded: true };
    case "table":
      return { id, type, rows: [["", ""], ["", ""]] };
    case "toc":
      return { id, type };
    case "embed":
      return { id, type, url: "" };
    case "bookmark":
      return { id, type, url: "" };
    case "page_link":
      return { id, type, pageId: "" };
    case "columns":
      return { id, type, columns: ["", ""] };
    case "database_view":
      return { id, type, view: "table", groupBy: "status" };
    case "chart":
      return { id, type };
    case "button":
      return { id, type, label: "➕ 추가", templateKey: "meeting_notes" };
    case "form":
      return { id, type, formKey: "leave_request" };
    case "quote":
      return { id, type, text: "" };
    case "code":
      return { id, type, text: "", language: "plain" };
    case "equation":
      return { id, type, text: "" };
    case "secret":
      return { id, type, label: "" };
    case "breadcrumb":
      return { id, type };
    default:
      return { id, type: type as any, text: "" };
  }
}

type SlashCommandType =
  | "paragraph"
  | "heading1"
  | "heading2"
  | "heading3"
  | "bulleted_list_item"
  | "numbered_list_item"
  | "checklist_item"
  | "divider"
  | "toggle"
  | "callout"
  | "table"
  | "toc"
  | "embed"
  | "bookmark"
  | "image"
  | "file"
  | "page_link"
  | "columns"
  | "template"
  | "db_table"
  | "db_board"
  | "db_gallery"
  | "db_calendar"
  | "db_timeline"
  | "db_chart"
  | "db_list"
  | "chart"
  | "button"
  | "form"
  | "quote"
  | "code"
  | "equation"
  | "secret"
  | "insert_date"
  | "insert_reminder"
  | "duplicate"
  | "delete"
  | "breadcrumb"
  | "link_existing_page";

const DB_VIEW_BY_COMMAND: Partial<Record<SlashCommandType, DatabaseViewType>> = {
  db_table: "table",
  db_board: "board",
  db_gallery: "gallery",
  db_calendar: "calendar",
  db_timeline: "timeline",
  db_chart: "chart",
  db_list: "list",
};

type SlashCommand = { label: string; type: SlashCommandType; aliases: string[]; hint?: string; preset?: TablePresetKey };

const SLASH_COMMANDS: SlashCommand[] = [
  { label: "텍스트", type: "paragraph", aliases: ["text", "plain"] },
  { label: "제목1", type: "heading1", aliases: ["heading 1", "h1"] },
  { label: "제목2", type: "heading2", aliases: ["heading 2", "h2"] },
  { label: "제목3", type: "heading3", aliases: ["heading 3", "h3"] },
  { label: "글머리표", type: "bulleted_list_item", aliases: ["bullet"] },
  { label: "번호 목록", type: "numbered_list_item", aliases: ["numbered", "num"] },
  { label: "체크리스트", type: "checklist_item", aliases: ["to-do", "todo"] },
  { label: "토글", type: "toggle", aliases: ["toggle"] },
  { label: "콜아웃", type: "callout", aliases: ["callout"] },
  { label: "인용문", type: "quote", aliases: ["quote"] },
  { label: "구분선", type: "divider", aliases: ["divider", "div"] },
  { label: "코드", type: "code", aliases: ["code"] },
  { label: "수식", type: "equation", aliases: ["equation", "math", "latex"] },
  { label: "민감정보", type: "secret", aliases: ["secret", "sensitive", "password", "비밀번호", "민감정보"] },
  { label: "오늘 날짜", type: "insert_date", aliases: ["date", "today", "날짜"] },
  { label: "알림 메모", type: "insert_reminder", aliases: ["reminder", "알림"] },
  { label: "표", type: "table", preset: "blank", aliases: ["table", "빈 표"], hint: "행과 열로 정리하는 간단한 표" },
  { label: "표 - 객실 관리", type: "table", preset: "rooms", aliases: ["table", "객실", "수리", "room"], hint: "객실 번호 · 문제 유형 · 처리 상태 · 담당자 · 메모" },
  { label: "표 - 연락처", type: "table", preset: "contacts", aliases: ["table", "연락처", "contact"], hint: "구분 · 이름 · 연락처 · 메모" },
  { label: "표 - 일정", type: "table", preset: "schedule", aliases: ["table", "일정", "schedule"], hint: "날짜 · 내용 · 담당자 · 상태" },
  { label: "목차", type: "toc", aliases: ["table of contents", "toc"] },
  { label: "임베드", type: "embed", aliases: ["embed", "youtube", "google drive"] },
  { label: "북마크", type: "bookmark", aliases: ["bookmark", "link", "book", "web"] },
  { label: "이미지 삽입", type: "image", aliases: ["image"] },
  { label: "파일 첨부", type: "file", aliases: ["file", "pdf", "video", "audio", "동영상", "음성"] },
  { label: "페이지", type: "page_link", aliases: ["page", "새 페이지"] },
  { label: "기존 페이지 연결", type: "link_existing_page", aliases: ["link to page", "기존 페이지"] },
  { label: "컬럼 (2~5단)", type: "columns", aliases: ["columns", "column", "단 나누기"] },
  { label: "템플릿", type: "template", aliases: ["template"] },
  { label: "데이터베이스 - 테이블", type: "db_table", aliases: ["database", "table view"], hint: "페이지를 행으로 모아 관리" },
  { label: "데이터베이스 - 보드", type: "db_board", aliases: ["board", "kanban"] },
  { label: "데이터베이스 - 갤러리", type: "db_gallery", aliases: ["gallery"] },
  { label: "데이터베이스 - 캘린더", type: "db_calendar", aliases: ["calendar"] },
  { label: "데이터베이스 - 타임라인", type: "db_timeline", aliases: ["timeline"] },
  { label: "데이터베이스 - 요약 차트", type: "db_chart", aliases: ["database chart", "db chart"] },
  { label: "데이터베이스 - 리스트", type: "db_list", aliases: ["list"] },
  { label: "차트", type: "chart", aliases: ["chart", "graph"] },
  { label: "버튼", type: "button", aliases: ["button"] },
  { label: "폼", type: "form", aliases: ["form"] },
  { label: "현재 위치", type: "breadcrumb", aliases: ["breadcrumb"] },
  { label: "현재 블록 복제", type: "duplicate", aliases: ["duplicate", "복제"] },
  { label: "현재 블록 삭제", type: "delete", aliases: ["delete", "삭제"] },
];

function filterCommands(query: string) {
  const q = query.trim().toLowerCase();
  if (!q) return SLASH_COMMANDS;
  return SLASH_COMMANDS.filter((c) => c.label.toLowerCase().includes(q) || c.aliases.some((a) => a.includes(q)));
}

function headingLevel(type: PageBlock["type"]): 1 | 2 | 3 | null {
  if (type === "heading1") return 1;
  if (type === "heading2") return 2;
  if (type === "heading3") return 3;
  return null;
}

// Ctrl/Cmd+Shift+<digit> block-type shortcuts. Keyed by e.code so the
// mapping stays correct even when Shift changes what e.key reports for the
// number row (e.g. Shift+1 -> "!" on a US layout).
const BLOCK_TYPE_SHORTCUT: Record<string, PageBlock["type"]> = {
  Digit0: "paragraph",
  Digit1: "heading1",
  Digit2: "heading2",
  Digit3: "heading3",
  Digit4: "checklist_item",
  Digit5: "bulleted_list_item",
  Digit6: "numbered_list_item",
  Digit7: "toggle",
};

const MAX_BLOCK_INDENT = 8;

// Markdown-style auto-formatting: typing "# ", "- ", "1. ", "[] " or "> " at
// the start of a plain paragraph converts it to the matching block type,
// mirroring Notion's "입력만으로 만드는 빠른 블록" shortcuts.
function detectMarkdownAutoFormat(text: string): { type: PageBlock["type"]; rest: string; extra?: Record<string, unknown> } | null {
  let m = text.match(/^(#{1,3}) /);
  if (m) {
    const type = m[1].length === 1 ? "heading1" : m[1].length === 2 ? "heading2" : "heading3";
    return { type, rest: text.slice(m[0].length) };
  }
  if ((m = text.match(/^[-*] /))) {
    return { type: "bulleted_list_item", rest: text.slice(m[0].length) };
  }
  if ((m = text.match(/^\d+\. /))) {
    return { type: "numbered_list_item", rest: text.slice(m[0].length) };
  }
  if ((m = text.match(/^\[\] /))) {
    return { type: "checklist_item", rest: text.slice(m[0].length), extra: { checked: false } };
  }
  if ((m = text.match(/^> /))) {
    return { type: "quote", rest: text.slice(m[0].length) };
  }
  return null;
}

// "-->" becomes an arrow, firing as soon as the closing ">" is typed.
// Plain "--" is left as literal text.
function applyInlineDashShortcuts(text: string, caret: number): { text: string; caret: number } | null {
  const head = text.slice(0, caret);
  if (head.endsWith("-->")) {
    const next = head.slice(0, -3) + "→";
    return { text: next + text.slice(caret), caret: next.length };
  }
  return null;
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function isoDate(offsetDays: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  return d.toISOString().slice(0, 10);
}

type MentionEntry = { label: string; token: string };

function filterMentions(query: string, members: TeamMemberDTO[]): MentionEntry[] {
  const q = query.trim().toLowerCase();
  const dateEntries: MentionEntry[] = [
    { label: "오늘", token: `@[오늘](date:${isoDate(0)})` },
    { label: "내일", token: `@[내일](date:${isoDate(1)})` },
  ].filter((e) => !q || e.label.toLowerCase().includes(q));
  const memberEntries: MentionEntry[] = members
    .filter((m) => !q || m.name.toLowerCase().includes(q))
    .map((m) => ({ label: m.name, token: `@[${m.name}](user:${m.id})` }));
  return [...memberEntries, ...dateEntries];
}

export interface EditorHandle {
  appendDate: (onlyIfEmpty?: boolean) => void;
  focusFirstBlock: () => void;
}

export const Editor = forwardRef<EditorHandle, {
  pageId: string;
  content: PageContent;
  attachments: AttachmentDTO[];
  editable: boolean;
  onChange: (next: PageContent) => void;
  onOpenPage: (pageId: string) => void;
  onPagesChanged: () => void;
  onAttachmentUploaded: (attachment: AttachmentDTO) => void;
  pages: PageSummaryDTO[];
  members: TeamMemberDTO[];
  registerFileDropHandler: (handler: (files: FileList) => void) => void;
  presenceUsers: PresenceUser[];
  onCursorReport: (blockId: string | null, offset: number) => void;
  canViewSensitive: boolean;
  guestName?: string;
  guestColors: Record<string, string>;
  categories: PageCategoryDTO[];
}>(function Editor(
  { pageId, content, attachments, editable, onChange, onOpenPage, onPagesChanged, onAttachmentUploaded, pages, members, registerFileDropHandler, presenceUsers, onCursorReport, canViewSensitive, guestName, guestColors, categories },
  ref,
) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const [selectedBlockIds, setSelectedBlockIds] = useState<Set<string>>(() => new Set());
  const [marquee, setMarquee] = useState<{ startX: number; startY: number; x: number; y: number } | null>(null);
  const [marqueeRanges, setMarqueeRanges] = useState(() => new Map<string, TableCellRange>());
  const editorRef = useRef<HTMLDivElement>(null);
  const [picker, setPicker] = useState<"image" | "file" | "template" | "button_template" | "form" | "page_picker" | "replace_image" | null>(null);
  const [templateTargetId, setTemplateTargetId] = useState<string | null>(null);
  const [imageReplaceTargetId, setImageReplaceTargetId] = useState<string | null>(null);
  const [pagePickerQuery, setPagePickerQuery] = useState("");
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragTarget, setDragTarget] = useState<{
    id: string;
    position: "before" | "after";
    align: "left" | "center" | "right";
  } | null>(null);
  const dragPointerRef = useRef<{ x: number; y: number } | null>(null);
  const [slashMenu, setSlashMenu] = useState<{ blockId: string; query: string; highlighted: number } | null>(null);
  const [mentionMenu, setMentionMenu] = useState<{ blockId: string; query: string; highlighted: number; triggerStart: number } | null>(null);
  const [pendingUploads, setPendingUploads] = useState<{ id: string; previewUrl: string; afterId: string | null }[]>([]);
  const refs = useRef(new Map<string, HTMLTextAreaElement>());
  const pendingFocusIdRef = useRef<string | null>(null);
  const undoStackRef = useRef<PageContent[]>([]);
  const redoStackRef = useRef<PageContent[]>([]);
  const attachmentsById = new Map(attachments.map((a) => [a.id, a]));
  const contentRef = useRef(content);
  contentRef.current = content;

  useEffect(() => {
    const pendingId = pendingFocusIdRef.current;
    if (!pendingId || activeId !== pendingId) return;
    const target = refs.current.get(pendingId);
    if (!target) return;
    pendingFocusIdRef.current = null;
    target.focus();
    target.setSelectionRange(0, 0);
    onCursorReport(pendingId, 0);
  }, [activeId, onCursorReport]);

  const headings: HeadingRef[] = content.blocks
    .map((b) => {
      const level = headingLevel(b.type);
      return level && "text" in b ? { id: b.id, text: b.text, level } : null;
    })
    .filter((h): h is HeadingRef => h !== null);

  const remoteCursorsByBlock = new Map<string, PresenceUser[]>();
  for (const u of presenceUsers) {
    if (!u.blockId) continue;
    const list = remoteCursorsByBlock.get(u.blockId) ?? [];
    list.push(u);
    remoteCursorsByBlock.set(u.blockId, list);
  }

  const applyHistoryContent = useCallback(
    (next: PageContent) => {
      contentRef.current = next;
      setSelectedBlockIds(new Set());
      setActiveId(null);
      onCursorReport(null, 0);
      onChange(next);
    },
    [onChange, onCursorReport],
  );

  const undo = useCallback(() => {
    const previous = undoStackRef.current.pop();
    if (!previous) return;
    redoStackRef.current.push(contentRef.current);
    applyHistoryContent(previous);
  }, [applyHistoryContent]);

  const redo = useCallback(() => {
    const next = redoStackRef.current.pop();
    if (!next) return;
    undoStackRef.current.push(contentRef.current);
    applyHistoryContent(next);
  }, [applyHistoryContent]);

  const setBlocks = useCallback(
    (blocks: PageBlock[]) => {
      const current = contentRef.current;
      if (current.blocks === blocks) return;
      undoStackRef.current.push(current);
      if (undoStackRef.current.length > 100) undoStackRef.current.shift();
      redoStackRef.current = [];
      const next = { blocks };
      contentRef.current = next;
      onChange(next);
    },
    [onChange],
  );

  useImperativeHandle(ref, () => ({
    appendDate: (onlyIfEmpty = false) => {
      if (!editable) return;
      const blocks = contentRef.current.blocks;
      const next = withDate(blocks, onlyIfEmpty);
      if (next === blocks) return;
      const bullet = next[next.length - 1];
      setBlocks(next);
      if (!onlyIfEmpty) {
        pendingFocusIdRef.current = bullet.id;
        setActiveId(bullet.id);
      }
    },
    focusFirstBlock: () => {
      const first = contentRef.current.blocks.find((block) => "text" in block);
      if (!first) {
        const firstControl = editorRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>(
          ".block-wrapper input, .block-wrapper textarea",
        );
        if (firstControl) {
          firstControl.focus();
          return;
        }

        const paragraph = emptyBlockOfType("paragraph");
        pendingFocusIdRef.current = paragraph.id;
        setBlocks([...contentRef.current.blocks, paragraph]);
        setActiveId(paragraph.id);
        return;
      }
      const existing = refs.current.get(first.id);
      if (existing) {
        existing.focus();
        existing.setSelectionRange(0, 0);
        return;
      }
      pendingFocusIdRef.current = first.id;
      setActiveId(first.id);
    },
  }));

  useEffect(() => {
    const handleUndoRedo = (event: KeyboardEvent) => {
      if (!editable || !(event.ctrlKey || event.metaKey) || event.altKey) return;
      const target = event.target;
      const insideEditor = target instanceof Node && editorRef.current?.contains(target);
      if (
        !insideEditor &&
        (target instanceof HTMLInputElement ||
          target instanceof HTMLTextAreaElement ||
          (target instanceof HTMLElement && target.isContentEditable))
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      const isUndo = key === "z" && !event.shiftKey;
      const isRedo = (key === "z" && event.shiftKey) || key === "y";
      if (!isUndo && !isRedo) return;
      event.preventDefault();
      event.stopPropagation();
      if (isUndo) undo();
      else redo();
    };
    window.addEventListener("keydown", handleUndoRedo, true);
    return () => window.removeEventListener("keydown", handleUndoRedo, true);
  }, [editable, redo, undo]);

  useEffect(() => {
    if (pendingUploads.length === 0) return;
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, [pendingUploads.length]);

  const droppedFilesHandlerRef = useRef<(files: FileList) => void>(() => {});

  const handleDroppedFiles = async (files: FileList) => {
    const maxBytes = MAX_UPLOAD_MB * 1024 * 1024;
    const valid: File[] = [];
    for (const file of Array.from(files)) {
      const ext = extensionOf(file.name);
      if (!(ALLOWED_UPLOAD_EXTENSIONS as readonly string[]).includes(ext)) {
        alert(`허용되지 않은 파일 형식입니다: .${ext || "?"} (${file.name})`);
        continue;
      }
      const candidate = await compressImageForUpload(file, maxBytes);
      if (candidate.size > maxBytes) {
        alert(`파일 크기는 ${MAX_UPLOAD_MB}MB를 초과할 수 없습니다: ${file.name}`);
        continue;
      }
      valid.push(candidate);
    }
    if (valid.length === 0) return;

    const afterId = activeId;
    const pending = valid.map((file) => ({ id: crypto.randomUUID(), file, previewUrl: file.type.startsWith("image/") ? URL.createObjectURL(file) : "" }));
    setPendingUploads((prev) => [...prev, ...pending.filter((p) => p.previewUrl).map(({ id, previewUrl }) => ({ id, previewUrl, afterId }))]);

    Promise.allSettled(pending.map((p) => uploadAttachment(pageId, p.file, { idempotencyKey: p.id, guestName }))).then((results) => {
      setPendingUploads((prev) => prev.filter((p) => !pending.some((done) => done.id === p.id)));
      pending.forEach((p) => p.previewUrl && URL.revokeObjectURL(p.previewUrl));

      const failedNames = results
        .map((r, i) => (r.status === "rejected" ? { file: pending[i].file.name, reason: r.reason } : null))
        .filter((f): f is { file: string; reason: unknown } => f !== null);
      if (failedNames.length > 0) {
        console.error("업로드 실패:", failedNames);
        alert(failedNames.map((f) => `${f.file}: ${f.reason instanceof Error ? f.reason.message : String(f.reason)}`).join("\n"));
      }

      const uploaded = results.filter((r): r is PromiseFulfilledResult<AttachmentDTO> => r.status === "fulfilled").map((r) => r.value);
      if (uploaded.length === 0) return;
      uploaded.forEach((a) => onAttachmentUploaded(a));
      const newBlocks: PageBlock[] = uploaded.map((a) =>
        a.isImage ? { id: newBlockId(), type: "image", attachmentId: a.id } : { id: newBlockId(), type: "file", attachmentId: a.id },
      );
      let blocks = [...contentRef.current.blocks];
      let insertAt: number;
      if (afterId) {
        const idx = blocks.findIndex((b) => b.id === afterId);
        insertAt = idx === -1 ? blocks.length : idx + 1;
        blocks.splice(insertAt, 0, ...newBlocks);
      } else {
        insertAt = blocks.length;
        blocks.push(...newBlocks);
      }
      blocks = withTrailingParagraph(blocks, insertAt + newBlocks.length - 1);
      setBlocks(blocks);
    });
  };

  droppedFilesHandlerRef.current = handleDroppedFiles;

  useEffect(() => {
    registerFileDropHandler((files) => droppedFilesHandlerRef.current(files));
  }, [registerFileDropHandler]);

  // The editor marquee can start in the gutter or on an image. Grabbing a
  // block's dedicated handle is reserved for moving that block.
  const startMarqueeSelect = (e: React.MouseEvent) => {
    if (!editable || e.button !== 0) return;
    const target = e.target as HTMLElement;
    if (target.closest("[data-table-cell]") && !target.closest("button, input, .table-block__col-resize")) {
      setSelectedBlockIds(new Set());
      setMarqueeRanges((current) => current.size ? new Map() : current);
      return;
    }
    if (target.closest("textarea, input, button, a, select, [contenteditable], .block-drag-handle, .image-block__handle")) return;
    setSelectedBlockIds(new Set());
    setMarqueeRanges((current) => current.size ? new Map() : current);
    if (target.closest("[data-block-id]:not(.block-wrapper--image)") && !target.closest(".table-block-layout")) return;
    e.preventDefault();
    window.getSelection()?.removeAllRanges();
    editorRef.current?.focus({ preventScroll: true });
    setMarquee({ startX: e.clientX, startY: e.clientY, x: e.clientX, y: e.clientY });
  };

  const marqueeRef = useRef(marquee);
  marqueeRef.current = marquee;
  const marqueeActive = marquee !== null;

  useEffect(() => {
    // Depending on `marquee` itself (instead of just whether it's active)
    // would re-subscribe these listeners on every single pixel of mouse
    // movement, since a new object is set each time — that churn opened a
    // window where a stray move could sneak in and keep the box visible
    // for an extra frame after the button was actually released. Keying
    // off `marqueeActive` means we attach once per drag and read the live
    // rect from marqueeRef, so mouseup ends it immediately.
    if (!marqueeActive) return;
    const onMove = (e: MouseEvent) => {
      setMarquee((current) => (current ? { ...current, x: e.clientX, y: e.clientY } : current));
    };
    const onUp = (e: MouseEvent) => {
      const current = marqueeRef.current;
      if (!current) return;
      const moved = Math.max(Math.abs(e.clientX - current.startX), Math.abs(e.clientY - current.startY)) > 4;
      if (moved && editorRef.current) {
        const rect = selectionRect(current.startX, current.startY, e.clientX, e.clientY);
        const ranges = new Map<string, TableCellRange>();
        for (const table of editorRef.current.querySelectorAll<HTMLElement>("[data-table-selection]")) {
          const range = tableCellRange(table, rect);
          const id = table.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
          if (range && id) ranges.set(id, range);
        }
        setMarqueeRanges(ranges);
        const hits = new Set<string>();
        for (const block of editorRef.current.querySelectorAll<HTMLElement>("[data-block-id]:not(.block-wrapper--image, .block-wrapper--file, .block-wrapper--table)")) {
          if (overlaps(rect, block.getBoundingClientRect())) hits.add(block.dataset.blockId!);
        }
        setSelectedBlockIds(hits);
      }
      setMarquee(null);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, [marqueeActive]);

  // Dragging a block (e.g. an image) to the top/bottom edge of the scrolling
  // pane auto-scrolls it, same as reordering in Notion/Trello — otherwise a
  // block can't be moved above whatever's currently the first visible one.
  useEffect(() => {
    if (!draggedId) {
      dragPointerRef.current = null;
      return;
    }
    const EDGE = 72;
    const MAX_SPEED = 18;
    let raf = requestAnimationFrame(function step() {
      const pointer = dragPointerRef.current;
      const scrollEl = editorRef.current?.closest<HTMLElement>(".main");
      if (pointer && scrollEl) {
        const rect = scrollEl.getBoundingClientRect();
        const distTop = pointer.y - rect.top;
        const distBottom = rect.bottom - pointer.y;
        if (distTop < EDGE) {
          scrollEl.scrollTop -= MAX_SPEED * (1 - Math.max(distTop, 0) / EDGE);
        } else if (distBottom < EDGE) {
          scrollEl.scrollTop += MAX_SPEED * (1 - Math.max(distBottom, 0) / EDGE);
        }
      }
      raf = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(raf);
  }, [draggedId]);

  const deleteSelectedBlocks = useCallback(() => {
    const blocks = contentRef.current.blocks;
    const removesTable = blocks.some((block) => {
      if (block.type !== "table") return false;
      const range = marqueeRanges.get(block.id);
      return selectedBlockIds.has(block.id) || !!(range && coversTable(block.rows, range));
    });
    if (removesTable || marqueeRanges.size) {
      const message = removesTable
        ? "정말 선택한 표를 삭제할까요?"
        : "선택한 표 셀의 내용을 지울까요?";
      if (!window.confirm(message)) return;
    }
    setBlocks(blocks.flatMap((block) => {
      if (selectedBlockIds.has(block.id)) return [];
      const range = marqueeRanges.get(block.id);
      if (block.type !== "table" || !range) return [block];
      return coversTable(block.rows, range) ? [] : [{ ...block, rows: clearTableCells(block.rows, range) }];
    }));
    setSelectedBlockIds(new Set());
    setMarqueeRanges(new Map());
  }, [selectedBlockIds, marqueeRanges, setBlocks]);

  useEffect(() => {
    if (!editable) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.key !== "Backspace" && event.key !== "Delete") || event.defaultPrevented ||
          event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const editor = editorRef.current;
      if (!editor || document.querySelector("dialog[open]")) return;
      const active = document.activeElement;
      if (active?.closest("textarea, input, select, [contenteditable]:not([contenteditable='false'])")) return;

      if (editor.contains(active) && (selectedBlockIds.size || marqueeRanges.size)) {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat) deleteSelectedBlocks();
        return;
      }

      const selection = window.getSelection();
      if (!selection || selection.isCollapsed || !selection.rangeCount) return;
      const range = selection.getRangeAt(0);
      if (!editor.contains(range.startContainer) || !editor.contains(range.endContainer)) return;

      const offsets = new Map<string, [number, number]>();
      for (const text of editor.querySelectorAll<HTMLElement>("[data-inline-block-text]")) {
        if (!range.intersectsNode(text)) continue;
        const id = text.closest<HTMLElement>("[data-block-id]")?.dataset.blockId;
        if (!id) continue;
        const prefix = document.createRange();
        prefix.selectNodeContents(text);
        const offsetAt = (node: Node, offset: number, fallback: number) => {
          if (!text.contains(node)) return fallback;
          prefix.setEnd(node, offset);
          return prefix.toString().length;
        };
        const start = offsetAt(range.startContainer, range.startOffset, 0);
        const end = offsetAt(range.endContainer, range.endOffset, text.textContent?.length ?? 0);
        if (start < end) offsets.set(id, [start, end]);
      }
      if (offsets.size === 0) return;

      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      const blocks = contentRef.current.blocks.map((block) => {
        const offsetsForBlock = offsets.get(block.id);
        if (!("text" in block) || !offsetsForBlock) return block;
        return { ...block, text: deleteInlineRange(block.text, ...offsetsForBlock) };
      });
      setBlocks(blocks);
      selection.removeAllRanges();
    };
    // Capture the selection before the shell's Backspace navigation handler.
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [editable, selectedBlockIds, marqueeRanges, deleteSelectedBlocks, setBlocks]);

  useEffect(() => {
    if (selectedBlockIds.size === 0) return;
    const clearOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setSelectedBlockIds(new Set());
    };
    window.addEventListener("keydown", clearOnEscape);
    return () => window.removeEventListener("keydown", clearOnEscape);
  }, [selectedBlockIds]);

  const updateBlock = (id: string, patch: Partial<PageBlock>) => {
    setBlocks(content.blocks.map((b) => (b.id === id ? ({ ...b, ...patch } as PageBlock) : b)));
  };

  const insertBlock = (afterId: string | null, type: PageBlock["type"]) => {
    const block = emptyBlockOfType(type);
    const blocks = [...content.blocks];
    if (afterId) {
      const idx = blocks.findIndex((b) => b.id === afterId);
      blocks.splice(idx + 1, 0, block);
    } else {
      blocks.push(block);
    }
    setBlocks(blocks);
    pendingFocusIdRef.current = block.id;
    setActiveId(block.id);
  };

  const insertReferenceBlocks = (type: "image" | "file", newAttachments: AttachmentDTO[]) => {
    newAttachments.forEach((a) => onAttachmentUploaded(a));
    const newBlocks: PageBlock[] = newAttachments.map((a) =>
      type === "image" ? { id: newBlockId(), type: "image", attachmentId: a.id } : { id: newBlockId(), type: "file", attachmentId: a.id },
    );
    let blocks = [...content.blocks];
    let insertAt: number;
    if (activeId) {
      const idx = blocks.findIndex((b) => b.id === activeId);
      insertAt = idx + 1;
      blocks.splice(insertAt, 0, ...newBlocks);
    } else {
      insertAt = blocks.length;
      blocks.push(...newBlocks);
    }
    blocks = withTrailingParagraph(blocks, insertAt + newBlocks.length - 1);
    setBlocks(blocks);
    setPicker(null);
  };

  const insertImageUrlBlock = (url: string) => {
    const newBlock: PageBlock = { id: newBlockId(), type: "image", url };
    const blocks = [...content.blocks];
    if (activeId) {
      const idx = blocks.findIndex((b) => b.id === activeId);
      blocks.splice(idx + 1, 0, newBlock);
    } else {
      blocks.push(newBlock);
    }
    setBlocks(blocks);
    setPicker(null);
  };

  const openImageReplacePicker = (blockId: string) => {
    setImageReplaceTargetId(blockId);
    setPicker("replace_image");
  };

  const applyImageReplace = (newAttachments: AttachmentDTO[]) => {
    setPicker(null);
    const targetId = imageReplaceTargetId;
    setImageReplaceTargetId(null);
    const attachment = newAttachments[0];
    if (!targetId || !attachment) return;
    onAttachmentUploaded(attachment);
    updateBlock(targetId, { attachmentId: attachment.id, url: undefined } as Partial<PageBlock>);
  };

  // Rich paste from Notion (or any other HTML source): re-parse the
  // clipboard's HTML into this editor's own block types so headings, lists,
  // quotes, tables and bold/italic/etc. survive as structure, not just flat
  // text. A single plain paragraph is left to the browser's native paste so
  // caret-position splicing still works normally for everyday text pasting.
  const handleHtmlPaste = (block: PageBlock, e: React.ClipboardEvent<HTMLTextAreaElement>): boolean => {
    const html = e.clipboardData?.getData("text/html");
    if (!html) return false;
    const pastedBlocks = htmlToBlocks(html);
    const isSinglePlainParagraph = pastedBlocks.length === 1 && pastedBlocks[0].type === "paragraph";
    if (pastedBlocks.length === 0 || isSinglePlainParagraph) return false;

    e.preventDefault();
    const blocks = [...contentRef.current.blocks];
    const idx = blocks.findIndex((b) => b.id === block.id);
    if (idx === -1) return true;
    const replaceCurrent = TYPABLE_BLOCK_TYPES.has(block.type) && "text" in block && block.text === "";
    if (replaceCurrent) blocks.splice(idx, 1, ...pastedBlocks);
    else blocks.splice(idx + 1, 0, ...pastedBlocks);
    setBlocks(blocks);
    return true;
  };

  const handlePasteImage = async (block: PageBlock, e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const file = Array.from(e.clipboardData?.files ?? []).find((f) => f.type.startsWith("image/"));
    if (!file) {
      handleHtmlPaste(block, e);
      return;
    }
    e.preventDefault();

    const pendingId = crypto.randomUUID();
    const previewUrl = URL.createObjectURL(file);
    setPendingUploads((prev) => [...prev, { id: pendingId, previewUrl, afterId: block.id }]);

    try {
      const maxBytes = MAX_UPLOAD_MB * 1024 * 1024;
      const upload = await compressImageForUpload(file, maxBytes);
      if (upload.size > maxBytes) throw new Error(`파일 크기는 ${MAX_UPLOAD_MB}MB를 초과할 수 없습니다.`);
      const attachment = await uploadAttachment(pageId, upload, { idempotencyKey: pendingId, guestName });
      onAttachmentUploaded(attachment);
      const idx = contentRef.current.blocks.findIndex((b) => b.id === block.id);
      const newBlock: PageBlock = { id: newBlockId(), type: "image", attachmentId: attachment.id };
      const blocks = [...contentRef.current.blocks];
      blocks.splice(idx === -1 ? blocks.length : idx + 1, 0, newBlock);
      setBlocks(blocks);
    } catch (err) {
      console.error("붙여넣기 업로드 실패:", err);
      alert(`이미지 붙여넣기에 실패했습니다: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setPendingUploads((prev) => prev.filter((p) => p.id !== pendingId));
      URL.revokeObjectURL(previewUrl);
    }
  };

  const moveBlock = (
    draggedBlockId: string,
    targetBlockId: string,
    position: "before" | "after",
    align: "left" | "center" | "right",
  ) => {
    const blocks = [...content.blocks];
    const fromIdx = blocks.findIndex((b) => b.id === draggedBlockId);
    if (fromIdx === -1) return;
    if (draggedBlockId === targetBlockId) {
      const current = blocks[fromIdx];
      if (current.type === "image") blocks[fromIdx] = { ...current, align };
      setBlocks(blocks);
      return;
    }
    const [moved] = blocks.splice(fromIdx, 1);
    const targetIdx = blocks.findIndex((b) => b.id === targetBlockId);
    if (targetIdx === -1) return;
    const positioned = moved.type === "image" ? { ...moved, align } : moved;
    blocks.splice(position === "after" ? targetIdx + 1 : targetIdx, 0, positioned);
    setBlocks(blocks);
  };

  const linkDrag = useRef<{ id: string; x: number; y: number; button: number; active: boolean } | null>(null);
  const [nestTarget, setNestTarget] = useState<string | null>(null);
  const [savingLink, setSavingLink] = useState(false);
  const blockAt = (x: number, y: number) => {
    const row = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-block-id]");
    return row && editorRef.current?.contains(row) ? row : null;
  };

  const saveNestedLink = async (source: Extract<PageBlock, { type: "page_link" }>, target: typeof source) => {
    setSavingLink(true);
    try {
      await nestPageLink(source, target, pageId, guestName);
      if (editorRef.current) {
        setBlocks(contentRef.current.blocks.filter((b) =>
          b.id !== source.id || b.type !== "page_link" || b.pageId !== source.pageId
        ));
        onPagesChanged();
      }
    } catch {
      window.alert("이동을 완료하지 못해 원래 링크를 유지했습니다. 대상 페이지를 확인해 주세요.");
    } finally {
      setSavingLink(false);
    }
  };

  useEffect(() => {
    const clear = () => {
      if (!linkDrag.current) return;
      linkDrag.current = null;
      setDraggedId(null);
      setDragTarget(null);
      setNestTarget(null);
    };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") clear(); };
    const track = (event: MouseEvent) => {
      const drag = linkDrag.current;
      if (!drag) return;
      const release = event.type === "mouseup";
      if (release && event.button !== drag.button) return;
      const { clientX: x, clientY: y } = event;
      if (!drag.active && Math.hypot(x - drag.x, y - drag.y) < 4) {
        if (release) clear();
        return;
      }
      drag.active = true;
      const row = blockAt(x, y);
      const source = contentRef.current.blocks.find((b) => b.id === drag.id);
      const target = contentRef.current.blocks.find((b) => b.id === row?.dataset.blockId);
      if (release) {
        clear();
        if (drag.button === 0) {
          const suppress = (e: MouseEvent) => { e.preventDefault(); e.stopPropagation(); };
          window.addEventListener("click", suppress, { capture: true, once: true });
          setTimeout(() => window.removeEventListener("click", suppress, true), 0);
        }
      } else {
        setDraggedId(drag.id);
        dragPointerRef.current = { x, y };
      }
      if (!editable || !row || !target || source?.type !== "page_link" || target.id === drag.id) {
        setDragTarget(null);
        setNestTarget(null);
        return;
      }
      if (drag.button === 2) {
        if (target.type !== "page_link" || !canNest(source, target, pageId, pages)) {
          setNestTarget(null);
          return;
        }
        if (release) void saveNestedLink(source, target);
        else setNestTarget(target.id);
      } else {
        const rect = row.getBoundingClientRect();
        const position = y < rect.top + rect.height / 2 ? "before" : "after";
        if (release) moveBlock(source.id, target.id, position, "left");
        else setDragTarget({ id: target.id, position, align: "left" });
      }
    };
    window.addEventListener("mousemove", track);
    window.addEventListener("mouseup", track);
    window.addEventListener("blur", clear);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("mousemove", track);
      window.removeEventListener("mouseup", track);
      window.removeEventListener("blur", clear);
      window.removeEventListener("keydown", escape);
    };
  });

  const removeBlock = (id: string) => {
    setBlocks(content.blocks.filter((b) => b.id !== id));
  };

  const duplicateBlock = (id: string) => {
    const idx = content.blocks.findIndex((b) => b.id === id);
    if (idx === -1) return;
    const clone: PageBlock = { ...content.blocks[idx], id: newBlockId() };
    const blocks = [...content.blocks];
    blocks.splice(idx + 1, 0, clone);
    setBlocks(blocks);
  };

  const applyInlineWrap = (marker: string) => {
    const id = activeId;
    if (!id) return;
    const el = refs.current.get(id);
    const block = content.blocks.find((b) => b.id === id);
    if (!el || !block || !("text" in block)) return;
    const start = el.selectionStart ?? 0;
    const end = el.selectionEnd ?? 0;
    const text = block.text;
    const next = `${text.slice(0, start)}${marker}${text.slice(start, end)}${marker}${text.slice(end)}`;
    updateBlock(id, { text: next } as Partial<PageBlock>);
    requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + marker.length, end + marker.length);
    });
  };

  const applyLink = () => {
    const id = activeId;
    if (!id) return;
    const url = prompt("링크 URL을 입력하세요 (https://...)");
    if (!url) return;
    const el = refs.current.get(id);
    const block = content.blocks.find((b) => b.id === id);
    if (el && block && "text" in block) {
      const start = el.selectionStart ?? block.text.length;
      const end = el.selectionEnd ?? block.text.length;
      const label = block.text.slice(start, end) || "링크";
      const next = `${block.text.slice(0, start)}[${label}](${url})${block.text.slice(end)}`;
      updateBlock(id, { text: next } as Partial<PageBlock>);
    }
  };

  const applyTemplate = (key: TemplateKey) => {
    setPicker(null);
    const targetId = templateTargetId;
    setTemplateTargetId(null);
    if (!targetId) return;
    const idx = content.blocks.findIndex((b) => b.id === targetId);
    if (idx === -1) return;
    const newBlocks = buildTemplateBlocks(key);
    const blocks = [...content.blocks];
    blocks.splice(idx, 1, ...newBlocks);
    setBlocks(blocks);
    setActiveId(newBlocks[0].id);
    requestAnimationFrame(() => refs.current.get(newBlocks[0].id)?.focus());
  };

  const applyButtonTemplate = (key: TemplateKey) => {
    setPicker(null);
    const targetId = templateTargetId;
    setTemplateTargetId(null);
    if (!targetId) return;
    const label = `➕ ${TEMPLATES.find((t) => t.key === key)?.label ?? "추가"}`;
    updateBlock(targetId, { type: "button", label, templateKey: key } as Partial<PageBlock>);
  };

  const applyForm = (key: FormKey) => {
    setPicker(null);
    const targetId = templateTargetId;
    setTemplateTargetId(null);
    if (!targetId) return;
    updateBlock(targetId, { type: "form", formKey: key } as Partial<PageBlock>);
  };

  const applyExistingPageLink = (targetPageId: string) => {
    setPicker(null);
    setPagePickerQuery("");
    const targetId = templateTargetId;
    setTemplateTargetId(null);
    if (!targetId) return;
    updateBlock(targetId, { type: "page_link", pageId: targetPageId } as Partial<PageBlock>);
  };

  const insertMention = (block: PageBlock, entry: MentionEntry) => {
    if (!mentionMenu || !("text" in block)) return;
    const el = refs.current.get(block.id);
    const caret = el?.selectionStart ?? block.text.length;
    const before = block.text.slice(0, mentionMenu.triggerStart);
    const after = block.text.slice(caret);
    const inserted = `${entry.token} `;
    const next = `${before}${inserted}${after}`;
    updateBlock(block.id, { text: next } as Partial<PageBlock>);
    setMentionMenu(null);
    requestAnimationFrame(() => {
      const pos = before.length + inserted.length;
      el?.focus();
      el?.setSelectionRange(pos, pos);
    });
  };

  const insertTemplateAfter = (afterId: string, key: TemplateKey) => {
    const idx = content.blocks.findIndex((b) => b.id === afterId);
    if (idx === -1) return;
    const newBlocks = buildTemplateBlocks(key);
    const blocks = [...content.blocks];
    blocks.splice(idx + 1, 0, ...newBlocks);
    setBlocks(blocks);
  };

  const runSlashCommand = (block: PageBlock, cmd: SlashCommand) => {
    setSlashMenu(null);

    if (cmd.type === "duplicate") {
      duplicateBlock(block.id);
      return;
    }

    if (cmd.type === "delete") {
      removeBlock(block.id);
      return;
    }

    if (cmd.type === "insert_date") {
      const today = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long" }).format(new Date());
      updateBlock(block.id, { type: "paragraph", text: today } as Partial<PageBlock>);
      return;
    }

    if (cmd.type === "insert_reminder") {
      const when = prompt("알림 날짜와 시간을 입력하세요. (예: 2026-08-01 09:00)");
      if (!when?.trim()) {
        updateBlock(block.id, { type: "paragraph", text: "" } as Partial<PageBlock>);
        return;
      }
      updateBlock(block.id, { type: "callout", text: `⏰ ${when.trim()} — ` } as Partial<PageBlock>);
      setActiveId(block.id);
      requestAnimationFrame(() => refs.current.get(block.id)?.focus());
      return;
    }

    if (cmd.type === "image" || cmd.type === "file") {
      updateBlock(block.id, { text: "" } as Partial<PageBlock>);
      setActiveId(block.id);
      setPicker(cmd.type);
      return;
    }

    if (cmd.type === "template") {
      updateBlock(block.id, { text: "" } as Partial<PageBlock>);
      setTemplateTargetId(block.id);
      setPicker("template");
      return;
    }

    if (cmd.type === "button") {
      updateBlock(block.id, { text: "" } as Partial<PageBlock>);
      setTemplateTargetId(block.id);
      setPicker("button_template");
      return;
    }

    if (cmd.type === "form") {
      updateBlock(block.id, { text: "" } as Partial<PageBlock>);
      setTemplateTargetId(block.id);
      setPicker("form");
      return;
    }

    if (cmd.type === "chart") {
      updateBlock(block.id, { type: "chart" } as Partial<PageBlock>);
      return;
    }

    if (cmd.type === "quote") {
      updateBlock(block.id, { type: "quote", text: "" } as Partial<PageBlock>);
      setActiveId(block.id);
      requestAnimationFrame(() => refs.current.get(block.id)?.focus());
      return;
    }

    if (cmd.type === "code") {
      updateBlock(block.id, { type: "code", text: "", language: "plain" } as Partial<PageBlock>);
      setActiveId(block.id);
      requestAnimationFrame(() => refs.current.get(block.id)?.focus());
      return;
    }

    if (cmd.type === "equation") {
      updateBlock(block.id, { type: "equation", text: "" } as Partial<PageBlock>);
      setActiveId(block.id);
      requestAnimationFrame(() => refs.current.get(block.id)?.focus());
      return;
    }

    if (cmd.type === "secret") {
      updateBlock(block.id, { type: "secret", label: "" } as Partial<PageBlock>);
      return;
    }

    if (cmd.type === "breadcrumb") {
      updateBlock(block.id, { type: "breadcrumb" } as Partial<PageBlock>);
      return;
    }

    if (cmd.type === "link_existing_page") {
      updateBlock(block.id, { text: "" } as Partial<PageBlock>);
      setTemplateTargetId(block.id);
      setPagePickerQuery("");
      setPicker("page_picker");
      return;
    }

    if (cmd.type === "page_link") {
      updateBlock(block.id, { text: "" } as Partial<PageBlock>);
      api.createPage({ parentId: pageId }).then((newPage) => {
        updateBlock(block.id, { type: "page_link", pageId: newPage.id } as Partial<PageBlock>);
        onPagesChanged();
      });
      return;
    }

    if (cmd.type === "columns") {
      updateBlock(block.id, { type: "columns", columns: ["", ""] } as Partial<PageBlock>);
      return;
    }

    const dbView = DB_VIEW_BY_COMMAND[cmd.type];
    if (dbView) {
      updateBlock(block.id, { type: "database_view", view: dbView, groupBy: "status" } as Partial<PageBlock>);
      return;
    }

    if (cmd.type === "embed" || cmd.type === "bookmark") {
      const url = prompt(cmd.type === "embed" ? "임베드할 URL을 입력하세요 (YouTube, Google Drive 미리보기 링크 등)" : "북마크할 URL을 입력하세요 (https://...)");
      if (!url) {
        updateBlock(block.id, { text: "" } as Partial<PageBlock>);
        return;
      }
      updateBlock(block.id, { type: cmd.type, url } as Partial<PageBlock>);
      return;
    }

    if (cmd.type === "divider") {
      const idx = content.blocks.findIndex((b) => b.id === block.id);
      const dividerBlock: PageBlock = { id: block.id, type: "divider" };
      const nextParagraph = emptyBlockOfType("paragraph");
      const blocks = [...content.blocks];
      blocks[idx] = dividerBlock;
      blocks.splice(idx + 1, 0, nextParagraph);
      setBlocks(blocks);
      setActiveId(nextParagraph.id);
      requestAnimationFrame(() => refs.current.get(nextParagraph.id)?.focus());
      return;
    }

    if (cmd.type === "checklist_item") {
      updateBlock(block.id, { type: "checklist_item", text: "", checked: false } as Partial<PageBlock>);
      setActiveId(block.id);
      requestAnimationFrame(() => refs.current.get(block.id)?.focus());
      return;
    }

    if (cmd.type === "toggle") {
      updateBlock(block.id, { type: "toggle", text: "", body: "", expanded: true } as Partial<PageBlock>);
      setActiveId(block.id);
      requestAnimationFrame(() => refs.current.get(block.id)?.focus());
      return;
    }

    if (cmd.type === "callout") {
      updateBlock(block.id, { type: "callout", text: "" } as Partial<PageBlock>);
      setActiveId(block.id);
      requestAnimationFrame(() => refs.current.get(block.id)?.focus());
      return;
    }

    if (cmd.type === "table") {
      updateBlock(block.id, { type: "table", ...TABLE_PRESETS[cmd.preset ?? "blank"]() } as Partial<PageBlock>);
      return;
    }

    if (cmd.type === "toc") {
      updateBlock(block.id, { type: "toc" } as Partial<PageBlock>);
      return;
    }

    updateBlock(block.id, { type: cmd.type, text: "" } as Partial<PageBlock>);
    setActiveId(block.id);
    requestAnimationFrame(() => refs.current.get(block.id)?.focus());
  };

  const handleChangeText = (block: PageBlock, rawText: string, rawCaret: number) => {
    const dashShortcut = applyInlineDashShortcuts(rawText, rawCaret);
    const text = dashShortcut ? dashShortcut.text : rawText;
    const caret = dashShortcut ? dashShortcut.caret : rawCaret;
    if (dashShortcut) {
      requestAnimationFrame(() => {
        refs.current.get(block.id)?.setSelectionRange(dashShortcut.caret, dashShortcut.caret);
      });
    }

    if (block.type === "paragraph") {
      if (text === "---") {
        const idx = content.blocks.findIndex((b) => b.id === block.id);
        const dividerBlock: PageBlock = { id: block.id, type: "divider" };
        const nextParagraph = emptyBlockOfType("paragraph");
        const blocks = [...content.blocks];
        blocks[idx] = dividerBlock;
        blocks.splice(idx + 1, 0, nextParagraph);
        setBlocks(blocks);
        setActiveId(nextParagraph.id);
        requestAnimationFrame(() => refs.current.get(nextParagraph.id)?.focus());
        return;
      }
      const auto = detectMarkdownAutoFormat(text);
      if (auto) {
        updateBlock(block.id, { type: auto.type, text: auto.rest, ...(auto.extra ?? {}) } as Partial<PageBlock>);
        onCursorReport(block.id, auto.rest.length);
        requestAnimationFrame(() => {
          const el = refs.current.get(block.id);
          el?.setSelectionRange(auto.rest.length, auto.rest.length);
        });
        return;
      }
    }

    updateBlock(block.id, { text } as Partial<PageBlock>);
    onCursorReport(block.id, caret);

    if (text.startsWith("/")) {
      setSlashMenu({ blockId: block.id, query: text.slice(1), highlighted: 0 });
    } else if (slashMenu?.blockId === block.id) {
      setSlashMenu(null);
    }

    const uptoCaret = text.slice(0, caret);
    const atMatch = uptoCaret.match(/@([^\s@]*)$/);
    if (atMatch) {
      setMentionMenu({ blockId: block.id, query: atMatch[1], highlighted: 0, triggerStart: caret - atMatch[0].length });
    } else if (mentionMenu?.blockId === block.id) {
      setMentionMenu(null);
    }
  };

  const handleKeyDown = (block: PageBlock, e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key === ";" && "text" in block) {
      e.preventDefault();
      const now = new Date();
      const stamp = `${now.getFullYear()}-${pad2(now.getMonth() + 1)}-${pad2(now.getDate())} ${pad2(now.getHours())}:${pad2(now.getMinutes())}`;
      const el = e.currentTarget;
      const start = el.selectionStart ?? block.text.length;
      const end = el.selectionEnd ?? start;
      const nextText = block.text.slice(0, start) + stamp + block.text.slice(end);
      const nextCaret = start + stamp.length;
      updateBlock(block.id, { text: nextText } as Partial<PageBlock>);
      onCursorReport(block.id, nextCaret);
      requestAnimationFrame(() => {
        refs.current.get(block.id)?.setSelectionRange(nextCaret, nextCaret);
      });
      return;
    }

    if (mentionMenu && mentionMenu.blockId === block.id) {
      const filtered = filterMentions(mentionMenu.query, members);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setMentionMenu({ ...mentionMenu, highlighted: filtered.length ? (mentionMenu.highlighted + 1) % filtered.length : 0 });
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setMentionMenu({ ...mentionMenu, highlighted: filtered.length ? (mentionMenu.highlighted - 1 + filtered.length) % filtered.length : 0 });
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        const entry = filtered[mentionMenu.highlighted];
        if (entry) insertMention(block, entry);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setMentionMenu(null);
        return;
      }
    }

    if (slashMenu && slashMenu.blockId === block.id) {
      const filtered = filterCommands(slashMenu.query);
      if (e.key === "ArrowDown") {
        e.preventDefault();
        setSlashMenu({ ...slashMenu, highlighted: filtered.length ? (slashMenu.highlighted + 1) % filtered.length : 0 });
        return;
      }
      if (e.key === "ArrowUp") {
        e.preventDefault();
        setSlashMenu({ ...slashMenu, highlighted: filtered.length ? (slashMenu.highlighted - 1 + filtered.length) % filtered.length : 0 });
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        const cmd = filtered[slashMenu.highlighted];
        if (cmd) runSlashCommand(block, cmd);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSlashMenu(null);
        return;
      }
    }

    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "a") {
      e.preventDefault();
      setSelectedBlockIds(new Set(content.blocks.map((candidate) => candidate.id)));
      setSlashMenu(null);
      setMentionMenu(null);
      return;
    }

    if (selectedBlockIds.has(block.id)) {
      if (e.key === "Escape") {
        e.preventDefault();
        setSelectedBlockIds(new Set());
        return;
      }
      if (e.key === "Backspace" || e.key === "Delete") {
        e.preventDefault();
        if (!e.repeat) deleteSelectedBlocks();
        return;
      }
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const idx = content.blocks.findIndex((b) => b.id === block.id);
        const target = content.blocks[idx + (e.key === "ArrowUp" ? -1 : 1)];
        if (target) setSelectedBlockIds(new Set([target.id]));
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        setSelectedBlockIds(new Set());
        return;
      }
      setSelectedBlockIds(new Set());
    } else if (e.key === "Escape") {
      e.preventDefault();
      setSelectedBlockIds(new Set([block.id]));
      return;
    }

    if ((e.ctrlKey || e.metaKey) && e.shiftKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const idx = content.blocks.findIndex((b) => b.id === block.id);
      const targetIdx = idx + (e.key === "ArrowUp" ? -1 : 1);
      if (targetIdx >= 0 && targetIdx < content.blocks.length) {
        const blocks = [...content.blocks];
        [blocks[idx], blocks[targetIdx]] = [blocks[targetIdx], blocks[idx]];
        setBlocks(blocks);
        requestAnimationFrame(() => refs.current.get(block.id)?.focus());
      }
      return;
    }

    if (e.key === "Tab") {
      e.preventDefault();
      const current = block.indent ?? 0;
      if (e.shiftKey) {
        if (current > 0) updateBlock(block.id, { indent: current - 1 } as Partial<PageBlock>);
      } else if (current < MAX_BLOCK_INDENT) {
        updateBlock(block.id, { indent: current + 1 } as Partial<PageBlock>);
      }
      return;
    }

    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && "text" in block && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      const textarea = e.currentTarget;
      const caret = textarea.selectionStart ?? 0;
      const text = textarea.value;
      const currentTop = caretPixelPosition(textarea, caret).top;
      const currentLeft = caretPixelPosition(textarea, caret).left;
      const isCollapsed = textarea.selectionStart === textarea.selectionEnd;

      const isOnLastLine = caret === text.length || currentTop === caretPixelPosition(textarea, text.length).top;
      if (e.key === "ArrowDown" && isCollapsed && isOnLastLine) {
        const idx = content.blocks.findIndex((b) => b.id === block.id);
        const next = content.blocks.slice(idx + 1).find((b) => "text" in b);
        if (next && "text" in next) {
          e.preventDefault();
          setActiveId(next.id);
          requestAnimationFrame(() => {
            const el = refs.current.get(next.id);
            if (!el) return;
            el.focus();
            const offset = offsetAtEdgeLine(el, next.text, currentLeft, "first");
            el.setSelectionRange(offset, offset);
          });
          return;
        }
      }

      const isOnFirstLine = caret === 0 || currentTop === caretPixelPosition(textarea, 0).top;
      if (e.key === "ArrowUp" && isCollapsed && isOnFirstLine) {
        const idx = content.blocks.findIndex((b) => b.id === block.id);
        const prev = [...content.blocks.slice(0, idx)].reverse().find((b) => "text" in b);
        if (prev && "text" in prev) {
          e.preventDefault();
          setActiveId(prev.id);
          requestAnimationFrame(() => {
            const el = refs.current.get(prev.id);
            if (!el) return;
            el.focus();
            const offset = offsetAtEdgeLine(el, prev.text, currentLeft, "last");
            el.setSelectionRange(offset, offset);
          });
          return;
        }
      }

      // Let the browser perform its normal in-textarea line movement first.
      // If the caret did not move, it was already at the visual edge even
      // when mirror-based pixel measurement disagreed (which can happen with
      // browser font metrics and wrapping). Continue into the adjacent block.
      if (isCollapsed) {
        const direction = e.key === "ArrowDown" ? 1 : -1;
        requestAnimationFrame(() => {
          if (
            document.activeElement !== textarea ||
            textarea.selectionStart !== caret ||
            textarea.selectionEnd !== caret
          ) {
            return;
          }

          const idx = content.blocks.findIndex((b) => b.id === block.id);
          const candidates =
            direction === 1
              ? content.blocks.slice(idx + 1)
              : [...content.blocks.slice(0, idx)].reverse();
          const adjacent = candidates.find((b) => "text" in b);
          if (!adjacent || !("text" in adjacent)) return;

          setActiveId(adjacent.id);
          requestAnimationFrame(() => {
            const el = refs.current.get(adjacent.id);
            if (!el) return;
            el.focus();
            const offset = offsetAtEdgeLine(
              el,
              adjacent.text,
              currentLeft,
              direction === 1 ? "first" : "last",
            );
            el.setSelectionRange(offset, offset);
            onCursorReport(adjacent.id, offset);
          });
        });
      }
    }

    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") {
      e.preventDefault();
      applyInlineWrap("**");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "i") {
      e.preventDefault();
      applyInlineWrap("*");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "u") {
      e.preventDefault();
      applyInlineWrap("__");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      applyLink();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      applyInlineWrap("~");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "e") {
      e.preventDefault();
      applyInlineWrap("`");
      return;
    }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === "d") {
      e.preventDefault();
      duplicateBlock(block.id);
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.shiftKey && BLOCK_TYPE_SHORTCUT[e.code] && "text" in block) {
      e.preventDefault();
      const type = BLOCK_TYPE_SHORTCUT[e.code];
      if (type === "checklist_item") {
        updateBlock(block.id, { type, text: block.text, checked: false } as Partial<PageBlock>);
      } else if (type === "toggle") {
        updateBlock(block.id, { type, text: block.text, body: "", expanded: true } as Partial<PageBlock>);
      } else {
        updateBlock(block.id, { type, text: block.text } as Partial<PageBlock>);
      }
      return;
    }

    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      const followType = block.type === "bulleted_list_item" || block.type === "numbered_list_item" || block.type === "checklist_item" ? block.type : "paragraph";
      insertBlock(block.id, followType);
      return;
    }
    // Backspace on an empty numbered/bulleted list item or toggle first drops
    // just the list/toggle formatting (stays in the same block) — only a
    // second Backspace, now on a plain empty paragraph, merges into the
    // previous block via the branch below.
    if (
      e.key === "Backspace" &&
      (block.type === "bulleted_list_item" || block.type === "numbered_list_item" || block.type === "toggle") &&
      block.text === ""
    ) {
      e.preventDefault();
      updateBlock(block.id, { type: "paragraph", text: "" } as Partial<PageBlock>);
      requestAnimationFrame(() => refs.current.get(block.id)?.focus());
      return;
    }
    if (e.key === "Backspace" && "text" in block && block.text === "" && content.blocks.length > 1) {
      e.preventDefault();
      const idx = content.blocks.findIndex((b) => b.id === block.id);
      removeBlock(block.id);
      const prev = content.blocks[idx - 1];
      if (prev) {
        setActiveId(prev.id);
        requestAnimationFrame(() => refs.current.get(prev.id)?.focus());
      }
    }
  };

  // Numbered lists restart at 1 for each contiguous run of numbered_list_item
  // blocks, instead of counting every block's position on the page. Bulleted/
  // checklist items don't break a run — pasted Notion content flattens a
  // numbered step's nested sub-bullets into plain sibling blocks right after
  // that step (this editor's list blocks have no indent level), and those
  // sub-bullets shouldn't reset the outer step count back to 1.
  const listNumbers = new Map<string, number>();
  {
    let run = 0;
    for (const b of content.blocks) {
      if (b.type === "numbered_list_item") {
        run += 1;
        listNumbers.set(b.id, run);
      } else if (b.type !== "bulleted_list_item" && b.type !== "checklist_item") {
        run = 0;
      }
    }
  }

  // A collapsed toggle hides every block indented deeper than it, up to the
  // next block back at its own indent level or shallower (its "children").
  // Pasted Notion toggles rely on this: they aren't a separate container,
  // just a toggle block followed by ordinary indented sibling blocks.
  const hiddenBlockIds = new Set<string>();
  {
    let collapseFloor: number | null = null;
    for (const b of content.blocks) {
      const indent = b.indent ?? 0;
      if (collapseFloor !== null && indent > collapseFloor) {
        hiddenBlockIds.add(b.id);
        continue;
      }
      collapseFloor = null;
      if (b.type === "toggle" && !b.expanded) collapseFloor = indent;
    }
  }

  return (
    <div
      className="editor"
      tabIndex={-1}
      ref={editorRef}
      onMouseDown={startMarqueeSelect}
      onDragOver={(e) => {
        if (draggedId) dragPointerRef.current = { x: e.clientX, y: e.clientY };
      }}
    >
      {marquee && (
        <div
          className="editor__marquee"
          style={{
            left: Math.min(marquee.startX, marquee.x) - (editorRef.current?.getBoundingClientRect().left ?? 0),
            top: Math.min(marquee.startY, marquee.y) - (editorRef.current?.getBoundingClientRect().top ?? 0),
            width: Math.abs(marquee.x - marquee.startX),
            height: Math.abs(marquee.y - marquee.startY),
          }}
        />
      )}
      {content.blocks.map((block, i) => {
        if (hiddenBlockIds.has(block.id)) return null;
        return (
        <div
          key={block.id}
          onSelectCapture={(event) => {
            const target = event.target;
            if (target instanceof HTMLTextAreaElement) {
              onCursorReport(block.id, target.selectionStart ?? 0);
            }
          }}
        >
          <div
            data-block-id={block.id}
            onMouseDown={(event) => {
              if (!editable || savingLink || block.type !== "page_link" || ![0, 2].includes(event.button)) return;
              if (!(event.target as HTMLElement).closest(".page-link-block, .block-drag-handle")) return;
              event.preventDefault();
              event.stopPropagation();
              linkDrag.current = { id: block.id, button: event.button, x: event.clientX, y: event.clientY, active: false };
            }}
            onContextMenu={(event) => {
              if (editable && block.type === "page_link") event.preventDefault();
            }}
            title={editable && block.type === "page_link" ? "왼쪽 드래그로 순서 변경 · 오른쪽 드래그로 다른 페이지 안에 넣기" : undefined}
            className={[
              "block-wrapper",
              `block-wrapper--${block.type}`,
              block.type === "file" && editable ? "block-wrapper--file-movable" : "",
              nestTarget === block.id ? "block-wrapper--nest" : "",
              draggedId === block.id ? "block-wrapper--dragging" : "",
              dragTarget?.id === block.id ? `block-wrapper--drop-${dragTarget.position}` : "",
              !linkDrag.current && dragTarget?.id === block.id ? `block-wrapper--align-${dragTarget.align}` : "",
              selectedBlockIds.has(block.id) ? "block-wrapper--selected" : "",
            ]
              .filter(Boolean)
              .join(" ")}
            style={block.indent ? { marginLeft: block.indent * 24 } : undefined}
            draggable={editable && block.type === "file"}
            onDragStart={(e) => {
              if (!editable || block.type !== "file") return;
              if ((e.target as HTMLElement).closest("button, input")) {
                e.preventDefault();
                return;
              }
              e.dataTransfer.clearData();
              e.dataTransfer.effectAllowed = "move";
              e.dataTransfer.setData("text/plain", block.id);
              e.dataTransfer.setData(INTERNAL_BLOCK_DRAG_TYPE, block.id);
              setDraggedId(block.id);
            }}
            onDragOver={(e) => {
              if (!editable || !draggedId) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = "move";
              const rect = e.currentTarget.getBoundingClientRect();
              const position = e.clientY < rect.top + rect.height / 2 ? "before" : "after";
              const horizontalRatio = (e.clientX - rect.left) / rect.width;
              const align = horizontalRatio < 1 / 3 ? "left" : horizontalRatio > 2 / 3 ? "right" : "center";
              setDragTarget({ id: block.id, position, align });
            }}
            onDrop={(e) => {
              if (!editable || !draggedId) return;
              e.preventDefault();
              const position = dragTarget?.id === block.id ? dragTarget.position : "before";
              const align = dragTarget?.id === block.id ? dragTarget.align : "left";
              moveBlock(draggedId, block.id, position, align);
              setDraggedId(null);
              setDragTarget(null);
            }}
            onDragEnd={() => {
              setDraggedId(null);
              setDragTarget(null);
            }}
          >
            {editable && (
              <span
                className="block-drag-handle"
                draggable={block.type !== "page_link"}
                onDragStart={(e) => {
                  e.dataTransfer.clearData();
                  e.dataTransfer.effectAllowed = "move";
                  e.dataTransfer.setData("text/plain", block.id);
                  e.dataTransfer.setData(INTERNAL_BLOCK_DRAG_TYPE, block.id);
                  setDraggedId(block.id);
                }}
                onDragEnd={() => {
                  setDraggedId(null);
                  setDragTarget(null);
                }}
                title="드래그해서 순서 변경"
              >
                ⋮⋮
              </span>
            )}
            <div className="block-wrapper__content">
              <Block
                block={block}
                index={i}
                listNumber={listNumbers.get(block.id) ?? 1}
                active={activeId === block.id}
                attachmentsById={attachmentsById}
                headings={headings}
                editable={editable}
                onFocus={() => {
                  setActiveId(block.id);
                  setSelectedBlockIds(new Set());
                  onCursorReport(block.id, refs.current.get(block.id)?.selectionStart ?? 0);
                }}
                onChangeText={(text, caret) => handleChangeText(block, text, caret)}
                onToggleChecked={() => block.type === "checklist_item" && updateBlock(block.id, { checked: !block.checked })}
                onKeyDownBlock={(e) => handleKeyDown(block, e)}
                onPasteBlock={(e) => handlePasteImage(block, e)}
                onRemoveBlock={() => removeBlock(block.id)}
                onInsertParagraphAfter={() => insertBlock(block.id, "paragraph")}
                marqueeRange={marqueeRanges.get(block.id)}
                focusMarqueeRange={marqueeRanges.size === 1 && marqueeRanges.has(block.id)}
                onDuplicateBlock={() => duplicateBlock(block.id)}
                onPatch={(patch) => updateBlock(block.id, patch)}
                onOpenPage={onOpenPage}
                currentPageId={pageId}
                pages={pages}
                members={members}
                onPagesChanged={onPagesChanged}
                onInsertTemplateAfter={insertTemplateAfter}
                onReplaceImage={openImageReplacePicker}
                remoteCursors={remoteCursorsByBlock.get(block.id) ?? []}
                registerRef={(el) => {
                  if (el) refs.current.set(block.id, el);
                  else refs.current.delete(block.id);
                }}
                canViewSensitive={canViewSensitive}
                guestName={guestName}
                guestColors={guestColors}
                categories={categories}
              />
            </div>
          </div>

          {slashMenu?.blockId === block.id && (
            <div className="slash-menu">
              {filterCommands(slashMenu.query).length === 0 && <div className="slash-menu__empty">일치하는 명령어가 없습니다</div>}
              {filterCommands(slashMenu.query).map((cmd, ci) => (
                <button
                  key={cmd.label}
                  type="button"
                  className={`slash-menu__item${ci === slashMenu.highlighted ? " slash-menu__item--active" : ""}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    runSlashCommand(block, cmd);
                  }}
                  onMouseEnter={() => setSlashMenu({ ...slashMenu, highlighted: ci })}
                >
                  <span className="slash-menu__label">{cmd.label}</span>
                  {cmd.hint && <span className="slash-menu__hint">{cmd.hint}</span>}
                </button>
              ))}
            </div>
          )}

          {mentionMenu?.blockId === block.id && (
            <div className="slash-menu">
              {filterMentions(mentionMenu.query, members).length === 0 && <div className="slash-menu__empty">일치하는 항목이 없습니다</div>}
              {filterMentions(mentionMenu.query, members).map((entry, ci) => (
                <button
                  key={entry.label}
                  type="button"
                  className={`slash-menu__item${ci === mentionMenu.highlighted ? " slash-menu__item--active" : ""}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertMention(block, entry);
                  }}
                  onMouseEnter={() => setMentionMenu({ ...mentionMenu, highlighted: ci })}
                >
                  {entry.label}
                </button>
              ))}
            </div>
          )}

          {pendingUploads
            .filter((p) => p.afterId === block.id)
            .map((p) => (
              <div key={p.id} className="block-row">
                <div className="pending-upload">
                  <img src={p.previewUrl} alt="" />
                  <span className="pending-upload__badge">업로드 중…</span>
                </div>
              </div>
            ))}
        </div>
        );
      })}

      {pendingUploads
        .filter((p) => p.afterId === null)
        .map((p) => (
          <div key={p.id} className="block-row">
            <div className="pending-upload">
              <img src={p.previewUrl} alt="" />
              <span className="pending-upload__badge">업로드 중…</span>
            </div>
          </div>
        ))}

      {(picker === "image" || picker === "file") && (
        <AttachmentPicker
          pageId={pageId}
          filterImagesOnly={picker === "image"}
          onPick={(atts) => insertReferenceBlocks(picker, atts)}
          onPickUrl={picker === "image" ? insertImageUrlBlock : undefined}
          onClose={() => setPicker(null)}
          guestName={guestName}
        />
      )}

      {picker === "replace_image" && (
        <AttachmentPicker pageId={pageId} filterImagesOnly onPick={applyImageReplace} onClose={() => setPicker(null)} guestName={guestName} />
      )}

      {picker === "template" && (
        <div className="modal-backdrop" onClick={() => setPicker(null)}>
          <div className="modal" style={{ width: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal__header">
              <strong>템플릿 선택</strong>
              <button type="button" onClick={() => setPicker(null)} style={{ border: "none", background: "none", cursor: "pointer", fontSize: 16 }}>
                ✕
              </button>
            </div>
            <div className="modal__body" style={{ alignItems: "stretch", gap: 8 }}>
              {TEMPLATES.map((t) => (
                <button
                  key={t.key}
                  type="button"
                  className="template-picker__item"
                  onClick={() => applyTemplate(t.key)}
                >
                  <div className="template-picker__label">{t.label}</div>
                  <div className="template-picker__desc">{t.description}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {picker === "button_template" && (
        <div className="modal-backdrop" onClick={() => setPicker(null)}>
          <div className="modal" style={{ width: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal__header">
              <strong>버튼을 누르면 삽입할 템플릿</strong>
              <button type="button" onClick={() => setPicker(null)} style={{ border: "none", background: "none", cursor: "pointer", fontSize: 16 }}>
                ✕
              </button>
            </div>
            <div className="modal__body" style={{ alignItems: "stretch", gap: 8 }}>
              {TEMPLATES.map((t) => (
                <button key={t.key} type="button" className="template-picker__item" onClick={() => applyButtonTemplate(t.key)}>
                  <div className="template-picker__label">{t.label}</div>
                  <div className="template-picker__desc">{t.description}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {picker === "form" && (
        <div className="modal-backdrop" onClick={() => setPicker(null)}>
          <div className="modal" style={{ width: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal__header">
              <strong>폼 선택</strong>
              <button type="button" onClick={() => setPicker(null)} style={{ border: "none", background: "none", cursor: "pointer", fontSize: 16 }}>
                ✕
              </button>
            </div>
            <div className="modal__body" style={{ alignItems: "stretch", gap: 8 }}>
              {FORM_LIST.map((f) => (
                <button key={f.key} type="button" className="template-picker__item" onClick={() => applyForm(f.key)}>
                  <div className="template-picker__label">{f.label}</div>
                  <div className="template-picker__desc">{f.description}</div>
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {picker === "page_picker" && (
        <div className="modal-backdrop" onClick={() => setPicker(null)}>
          <div className="modal" style={{ width: 420 }} onClick={(e) => e.stopPropagation()}>
            <div className="modal__header">
              <strong>연결할 페이지 선택</strong>
              <button type="button" onClick={() => setPicker(null)} style={{ border: "none", background: "none", cursor: "pointer", fontSize: 16 }}>
                ✕
              </button>
            </div>
            <div style={{ padding: "10px 16px 0" }}>
              <input
                autoFocus
                type="text"
                placeholder="페이지 제목 검색…"
                value={pagePickerQuery}
                onChange={(e) => setPagePickerQuery(e.target.value)}
                style={{ width: "100%", padding: "6px 10px", border: "1px solid var(--color-border)", borderRadius: 6, fontSize: 13 }}
              />
            </div>
            <div className="modal__body" style={{ alignItems: "stretch", gap: 4, maxHeight: 320 }}>
              {pages
                .filter((p) => !p.isDeleted && p.id !== pageId && p.title.toLowerCase().includes(pagePickerQuery.trim().toLowerCase()))
                .slice(0, 50)
                .map((p) => (
                  <button key={p.id} type="button" className="template-picker__item" onClick={() => applyExistingPageLink(p.id)}>
                    <div className="template-picker__label">{p.title}</div>
                  </button>
                ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
