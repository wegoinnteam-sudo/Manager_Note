import { fonts, readMemoStyle, memoKey, downloadMemo } from "./memo";
import "./memo.css";
import { useCallback, useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { AttachmentDTO, PageCategoryDTO, PageDetailDTO, PageSummaryDTO, TeamMemberDTO } from "@shared/types";
import { api, ApiClientError } from "@/lib/api";
import { useDebouncedCallback } from "@/hooks/useDebouncedCallback";
import { Editor, type EditorHandle } from "./Editor";
import { Comments } from "@/features/comments/Comments";
import { History } from "@/features/history/History";
import { HandoffTools } from "./HandoffTools";
import { usePageMargins } from "./PageMargins";
import { tableNeedsWidePage } from "./tableDefaults";
import type { PresenceUser } from "@/hooks/usePresence";

type SaveState = "idle" | "saving" | "saved" | "error" | "conflict";
const REFERENCE_WIDTH_KEY = "th_reference_panel_width";
const REFERENCE_POSITION_KEY = "th_reference_panel_position";
const REFERENCE_COLLAPSED_KEY = "th_reference_panel_collapsed";
const OFFLINE_KEY_PREFIX = "th_offline_page_";

interface ReferencePosition {
  x: number;
  y: number;
}

export function PageView({
  pageId,
  canEdit,
  canDelete,
  members,
  guestColors,
  autoFocusTitle,
  onConsumedAutoFocus,
  registerFileDropHandler,
  onDeleted,
  onPagesChanged,
  onOpenPage,
  pages,
  presenceUsers,
  onCursorReport,
  guestName,
  canViewSensitive,
  autoSave = true,
  categories,
  saveBeforeCloseRef,
  enablePageMargins = false,
}: {
  pageId: string;
  canEdit: boolean;
  canDelete: boolean;
  members: TeamMemberDTO[];
  guestColors: Record<string, string>;
  autoFocusTitle: boolean;
  onConsumedAutoFocus: () => void;
  registerFileDropHandler: (handler: (files: FileList) => void) => void;
  onDeleted: () => void;
  onPagesChanged: () => void;
  onOpenPage: (pageId: string) => void;
  pages: PageSummaryDTO[];
  presenceUsers: PresenceUser[];
  onCursorReport: (blockId: string | null, offset: number) => void;
  guestName?: string;
  canViewSensitive: boolean;
  // When false, shows an explicit Save button (used for the calendar date
  // peek panel) in addition to the autosave-on-change/on-leave behavior that
  // now always runs — edits used to be held purely locally in this mode and
  // silently dropped if the panel was closed before the button was pressed.
  autoSave?: boolean;
  categories: PageCategoryDTO[];
  saveBeforeCloseRef?: Ref<() => Promise<boolean>>;
  enablePageMargins?: boolean;
}) {
  const [page, setPage] = useState<PageDetailDTO | null>(null);
  const margins = usePageMargins(pageId, enablePageMargins && !!page);
  const [attachments, setAttachments] = useState<AttachmentDTO[]>([]);
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [referenceWidth, setReferenceWidth] = useState(() => {
    const saved = Number(localStorage.getItem(REFERENCE_WIDTH_KEY));
    return Number.isFinite(saved) && saved >= 200 && saved <= 520 ? saved : 260;
  });
  const [referencePosition, setReferencePosition] = useState<ReferencePosition>(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(REFERENCE_POSITION_KEY) ?? "") as ReferencePosition;
      if (Number.isFinite(saved.x) && Number.isFinite(saved.y)) return saved;
    } catch {
      // Use the default position when there is no saved location yet.
    }
    return { x: Math.max(16, window.innerWidth - 300), y: 64 };
  });
  const [referenceCollapsed, setReferenceCollapsed] = useState(
    () => localStorage.getItem(REFERENCE_COLLAPSED_KEY) === "1",
  );
  const [memo, setMemo] = useState(readMemoStyle);
  useEffect(() => {
    try { localStorage.setItem(memoKey, JSON.stringify(memo)); } catch { /* Session only. */ }
  }, [memo]);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const editorRef = useRef<EditorHandle>(null);
  const referencePanelRef = useRef<HTMLElement>(null);
  const loadedPageId = useRef<string | null>(null);
  const versionsRef = useRef({ version: 0, contentVersion: 0 });
  const pendingEditsRef = useRef<Partial<Pick<PageDetailDTO, "title" | "contentJson">>>({});
  const savingRef = useRef<Promise<boolean> | null>(null);

  const load = useCallback(async () => {
    try {
      const [detail, { attachments: rows }] = await Promise.all([api.getPage(pageId), api.listAttachments(pageId)]);
      versionsRef.current = { version: detail.version, contentVersion: detail.contentVersion };
      pendingEditsRef.current = {};
      setPage(detail);
      setAttachments(rows);
      const offlineKey = `${OFFLINE_KEY_PREFIX}${pageId}`;
      if (localStorage.getItem(offlineKey)) {
        localStorage.setItem(offlineKey, JSON.stringify({ savedAt: new Date().toISOString(), page: detail }));
      }
    } catch (error) {
      const cached = localStorage.getItem(`${OFFLINE_KEY_PREFIX}${pageId}`);
      if (!cached) throw error;
      const parsed = JSON.parse(cached) as { page?: PageDetailDTO };
      if (!parsed.page) throw error;
      versionsRef.current = { version: parsed.page.version, contentVersion: parsed.page.contentVersion };
      setPage(parsed.page);
      setAttachments([]);
      setSaveState("error");
    }
  }, [pageId]);

  useEffect(() => {
    setPage(null);
    load();
  }, [load]);

  useEffect(() => {
    if (page && autoFocusTitle && loadedPageId.current !== page.id) {
      loadedPageId.current = page.id;
      editorRef.current?.appendDate(true);
      titleRef.current?.focus();
      titleRef.current?.select();
      onConsumedAutoFocus();
    }
  }, [page, autoFocusTitle, onConsumedAutoFocus]);

  const savePendingEdits = useCallback((): Promise<boolean> => {
    if (savingRef.current) return savingRef.current;
    const edits = pendingEditsRef.current;
    if (edits.title === undefined && edits.contentJson === undefined) return Promise.resolve(true);

    const save = async () => {
      setSaveState("saving");
      try {
        // Drain edits made during a request using the version returned by that request.
        while (edits.title !== undefined || edits.contentJson !== undefined) {
          const { title, contentJson } = edits;
          if (title !== undefined) {
            const updated = await api.updatePageMeta(pageId, {
              expectedVersion: versionsRef.current.version, guestName, title,
            });
            versionsRef.current.version = updated.version;
            if (edits.title === title) delete edits.title;
            setPage((current) => current && {
              ...current, version: updated.version, updatedAt: updated.updatedAt, updatedBy: updated.updatedBy,
            });
            onPagesChanged();
          }
          if (contentJson !== undefined) {
            const updated = await api.updatePageContent(pageId, versionsRef.current.contentVersion, contentJson, guestName);
            versionsRef.current.contentVersion = updated.contentVersion;
            if (edits.contentJson === contentJson) delete edits.contentJson;
            setPage((current) => current && {
              ...current, contentVersion: updated.contentVersion, updatedAt: updated.updatedAt, updatedBy: updated.updatedBy,
            });
          }
        }
        setSaveState("saved");
        return true;
      } catch (err) {
        setSaveState(err instanceof ApiClientError && err.status === 409 ? "conflict" : "error");
        return false;
      }
    };
    savingRef.current = save().finally(() => { savingRef.current = null; });
    return savingRef.current;
  }, [pageId, guestName, onPagesChanged]);

  const debouncedSaveTitle = useDebouncedCallback(savePendingEdits, 400);
  const debouncedSaveContent = useDebouncedCallback(savePendingEdits, 500);

  const saveNow = useCallback(() => {
    debouncedSaveTitle.cancel();
    debouncedSaveContent.cancel();
    return savePendingEdits();
  }, [debouncedSaveTitle, debouncedSaveContent, savePendingEdits]);

  useImperativeHandle(saveBeforeCloseRef, () => saveNow, [saveNow]);

  useEffect(() => {
    if (!canEdit || !page) return;
    const saveImmediately = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== "s") return;
      event.preventDefault();
      saveNow();
    };
    window.addEventListener("keydown", saveImmediately);
    return () => window.removeEventListener("keydown", saveImmediately);
  }, [canEdit, page, saveNow]);

  // Flush any still-debouncing title/content save the moment this page is
  // left (switching pages remounts PageView via its `key` prop, and closing
  // the peek panel unmounts it too) so a pending edit isn't silently
  // discarded when only the debounce timer, not the save itself, was
  // cancelled. Applies in every mode — the peek panel used to skip this and
  // rely solely on its manual Save button, which dropped edits on close.
  useEffect(() => {
    return () => {
      debouncedSaveTitle.flush();
      debouncedSaveContent.flush();
    };
  }, [debouncedSaveTitle, debouncedSaveContent]);

  // Warn on tab close/refresh while a save is still pending or in flight —
  // there's no reliable way to force the request through on real unload, so
  // the best we can do is stop the user from leaving accidentally.
  useEffect(() => {
    const warnBeforeUnload = (event: BeforeUnloadEvent) => {
      const { title, contentJson } = pendingEditsRef.current;
      if (title === undefined && contentJson === undefined && !savingRef.current) return;
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", warnBeforeUnload);
    return () => window.removeEventListener("beforeunload", warnBeforeUnload);
  }, []);

  const clampReferencePosition = useCallback((position: ReferencePosition): ReferencePosition => {
    const panel = referencePanelRef.current;
    const width = panel?.offsetWidth ?? referenceWidth;
    const height = panel?.offsetHeight ?? 300;
    return {
      x: Math.max(0, Math.min(position.x, Math.max(0, window.innerWidth - Math.min(width, window.innerWidth)))),
      y: Math.max(0, Math.min(position.y, Math.max(0, window.innerHeight - Math.min(44, height)))),
    };
  }, [referenceWidth]);

  const startReferenceDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    if ((event.target as HTMLElement).closest("button")) return;
    event.preventDefault();
    const startX = event.clientX;
    const startY = event.clientY;
    const startPosition = referencePosition;
    const onMove = (moveEvent: PointerEvent) => {
      setReferencePosition(clampReferencePosition({
        x: Math.round(startPosition.x + moveEvent.clientX - startX),
        y: Math.round(startPosition.y + moveEvent.clientY - startY),
      }));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setReferencePosition((current) => {
        localStorage.setItem(REFERENCE_POSITION_KEY, JSON.stringify(current));
        return current;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  const startReferenceResize = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = referenceWidth;
    const onMove = (moveEvent: PointerEvent) => {
      setReferenceWidth(Math.max(200, Math.min(520, Math.round(startWidth + moveEvent.clientX - startX))));
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      setReferenceWidth((current) => {
        localStorage.setItem(REFERENCE_WIDTH_KEY, String(current));
        return current;
      });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  useEffect(() => {
    const keepReferenceOnScreen = () => setReferencePosition((current) => clampReferencePosition(current));
    window.addEventListener("resize", keepReferenceOnScreen);
    return () => window.removeEventListener("resize", keepReferenceOnScreen);
  }, [clampReferencePosition]);

  const toggleReferenceCollapsed = () => {
    setReferenceCollapsed((current) => {
      const next = !current;
      localStorage.setItem(REFERENCE_COLLAPSED_KEY, next ? "1" : "0");
      return next;
    });
  };

  const handleDelete = async () => {
    if (!page) return;
    if (!confirm("이 페이지를 휴지통으로 이동할까요?")) return;
    await api.deletePage(page.id, guestName);
    onPagesChanged();
    onDeleted();
  };

  if (!page) {
    return <div className="page-view">불러오는 중…</div>;
  }

  // The calendar already floats as its own draggable panel, so the 참고
  // reference panel would just clutter the screen on top of it — skip it
  // for pages that embed a calendar view.
  const hasCalendarBlock = page.contentJson.blocks.some((b) => b.type === "database_view" && b.view === "calendar");

  return (
    <div className="page-shell">
      {margins.dialog}
      <div
        ref={margins.contentRef}
        style={{ ...margins.style, "--memo-size": memo.size + "px", "--memo-font": '"' + memo.font + '"' } as React.CSSProperties}
        className={`page-view${page.contentJson.blocks.some((block) => block.type === "table" && tableNeedsWidePage(block)) ? " page-view--with-table" : ""}`}
      >
        {!autoSave && canEdit && (
          <div className="page-view__manual-save">
            <button type="button" onClick={saveNow} disabled={saveState === "saving"}>
              {saveState === "saving" ? "저장 중…" : "저장"}
            </button>
            <span className="page-view__manual-save-hint">수정한 내용은 자동으로 저장됩니다. 바로 저장하려면 누르세요.</span>
          </div>
        )}

        <div className="memo-bar">
          <span role="status">{saveState === "saving" ? "저장 중…" : saveState === "saved" ? "저장됨" : ""}</span>
          <select aria-label="글꼴" value={memo.font} onChange={e => setMemo({ ...memo, font: e.target.value })}>
            {fonts.map(font => <option key={font} value={font}>{font === "Memo Mix" ? "기본 혼합체" : font === "Malgun Gothic" ? "맑은 고딕" : font}</option>)}
          </select>
          <button aria-label="글자 작게" disabled={memo.size <= 14} onClick={() => setMemo({ ...memo, size: Math.max(14, memo.size - 2) })}>가−</button>
          <span>{memo.size}px</span>
          <button aria-label="글자 크게" disabled={memo.size >= 36} onClick={() => setMemo({ ...memo, size: Math.min(36, memo.size + 2) })}>가+</button>
          {canEdit && <button onClick={() => editorRef.current?.appendDate()}>오늘 날짜</button>}
          <button onClick={() => downloadMemo(page.title, page.contentJson.blocks)}>파일로 저장</button>
        </div>

        {saveState === "conflict" && (
          <div className="page-notice page-notice--warn" role="alert">
            <span>다른 사람이 먼저 이 페이지를 수정해서 내 변경 내용이 저장되지 않았습니다.</span>
            <button type="button" className="page-notice__action" onClick={load}>
              최신 내용 불러오기
            </button>
          </div>
        )}

        <textarea rows={1}
          aria-label="제목" spellCheck={false}
          ref={titleRef}
          className="page-view__title"
          value={page.title}
          disabled={!canEdit}
          onChange={(e) => {
            const title = e.target.value.replace(/\r?\n/g, " ");
            pendingEditsRef.current.title = title;
            setPage((current) => current && { ...current, title });
            debouncedSaveTitle();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              if (e.nativeEvent.isComposing) return;
              e.preventDefault();
              e.currentTarget.blur();
              editorRef.current?.focusFirstBlock();
            }
          }}
          onKeyUp={(e) => {
            if (e.key === "Enter" && document.activeElement === e.currentTarget) {
              e.preventDefault();
              e.currentTarget.blur();
              editorRef.current?.focusFirstBlock();
            }
          }}
          placeholder="제목 없음"
        />

        {saveState === "error" && (
          <div className="page-notice page-notice--danger" role="alert">
            저장하지 못했습니다. 인터넷 연결을 확인한 뒤 다시 저장해 주세요.
          </div>
        )}

        <Editor
          ref={editorRef}
          pageId={page.id}
          content={page.contentJson}
          attachments={attachments}
          editable={canEdit}
          onChange={(content) => {
            pendingEditsRef.current.contentJson = content;
            setPage((current) => current && { ...current, contentJson: content });
            debouncedSaveContent();
          }}
          onOpenPage={onOpenPage}
          onPagesChanged={onPagesChanged}
          onAttachmentUploaded={(a) => setAttachments((prev) => [...prev, a])}
          pages={pages}
          members={members}
          registerFileDropHandler={registerFileDropHandler}
          presenceUsers={presenceUsers.filter((u) => u.pageId === page.id)}
          onCursorReport={onCursorReport}
          canViewSensitive={canViewSensitive}
          guestName={guestName}
          guestColors={guestColors}
          categories={categories}
        />

        <Comments pageId={page.id} canComment={canEdit} guestName={guestName} />
        <History pageId={page.id} members={members} />

        {canDelete && (
          <div className="page-view__footer">
            <button type="button" className="page-btn page-btn--danger" onClick={handleDelete}>
              휴지통으로 이동
            </button>
          </div>
        )}
      </div>

      {!hasCalendarBlock && (
        <aside
          ref={referencePanelRef}
          className="page-side"
          style={{ width: referenceWidth, left: referencePosition.x, top: referencePosition.y }}
          onPointerDown={(event) => event.currentTarget.focus()}
          tabIndex={-1}
        >
          {!referenceCollapsed && (
            <button
              type="button"
              className="page-side__resize"
              onPointerDown={startReferenceResize}
              aria-label="참고 패널 너비 조절"
              title="드래그해서 너비 조절"
            />
          )}
          <div className="page-side__header" onPointerDown={startReferenceDrag} title="드래그해서 참고 창 이동">
            <div className="page-side__label">참고</div>
            {!referenceCollapsed && <span className="page-side__drag-hint">이동</span>}
            <button
              type="button"
              className="page-side__collapse"
              onClick={toggleReferenceCollapsed}
              aria-label={referenceCollapsed ? "참고 패널 펼치기" : "참고 패널 접기"}
              title={referenceCollapsed ? "펼치기" : "접기"}
            >
              {referenceCollapsed ? "+" : "−"}
            </button>
          </div>
          {!referenceCollapsed && (
            <div className="page-side__content">
              <HandoffTools pageId={page.id} content={page.contentJson} onQuestionsChanged={onPagesChanged} />
            </div>
          )}
        </aside>
      )}
    </div>
  );
}
