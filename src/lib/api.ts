import { compressImageForUpload } from "./imageCompression";
import type { CancellationInput } from "@shared/cancellations";
import type { CancellationRecord } from "@/features/cancellations/types";
import type { Project, ProjectDetail, ProjectInput, ProjectTaskInput } from "@shared/projects";
import type {
  UserDTO,
  PageSummaryDTO,
  PageDetailDTO,
  AttachmentDTO,
  CommentDTO,
  StatusHistoryDTO,
  PageContent,
  HandoffStatus,
  Role,
  TeamMemberDTO,
  InlineQuestionDTO,
  PageCategory,
  PageCategoryDTO,
  ActivityFeedItemDTO,
  CategoryShortcut,
  MenuKey,
  HandoverCategory,
  HandoverNoticeDTO,
  HandoverPhotoDTO,
  HandoverCommentDTO,
} from "@shared/types";
import type { AiAnswer, AiStatus } from "@shared/ai";

export const GUEST_NAME_KEY = "th_guest_name";

export class ApiClientError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function readCookie(name: string): string | null {
  const match = document.cookie.match(new RegExp(`(?:^|; )${name}=([^;]*)`));
  return match ? decodeURIComponent(match[1]) : null;
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const method = (init.method ?? "GET").toUpperCase();
  const headers = new Headers(init.headers);
  if (!headers.has("Content-Type") && init.body && typeof init.body === "string") {
    headers.set("Content-Type", "application/json");
  }
  if (method !== "GET" && method !== "HEAD") {
    const csrf = readCookie("th_csrf");
    if (csrf) headers.set("X-CSRF-Token", csrf);
  }

  const res = await fetch(path, { ...init, method, headers, credentials: "include" });
  if (res.status === 204) return undefined as T;

  const isJson = res.headers.get("content-type")?.includes("application/json");
  const body = isJson ? await res.json().catch(() => null) : null;

  if (!res.ok) {
    throw new ApiClientError(res.status, body?.error ?? "error", body?.message ?? `요청 실패 (${res.status})`);
  }
  return body as T;
}

// The activity feed tells teammates apart by this name, not by login (most
// share one account), so an edit sent without it is hidden from everyone as
// if it were their own. Callers may pass a name; this covers those that don't.
function storedGuestName(): string | undefined {
  return localStorage.getItem(GUEST_NAME_KEY) || undefined;
}

const projectsPath = "/api/projects";

export type PhotoFiles = Record<string, File[]>;

async function saveProjectForm<T = void>(path: string, method: string, fields: object, files: PhotoFiles = {}) {
  const json = JSON.stringify(fields);
  const body = new FormData();
  let total = 0;
  const limit = 15 * 1024 * 1024;
  for (const [target, selection] of Object.entries(files)) {
    for (const file of selection) {
      const photo = await compressImageForUpload(file, limit);
      total += photo.size;
      if (total > limit) throw new Error("사진 합계가 15MB를 초과합니다. 나누어 저장해 주세요.");
      if (!photo.size) throw new Error("빈 사진은 첨부할 수 없습니다.");
      body.append(target, photo);
    }
  }
  if (total) body.set("fields", json);
  return request<T>(projectsPath + path, { method, body: total ? body : json });
}

function projectMutation(path: string, method: string, input?: object) {
  return request<void>(projectsPath + path, { method, body: input && JSON.stringify(input) });
}

const cancellationsPath = "/api/cancellations";

export const api = {
  listCancellations: () => request<{ records: CancellationRecord[] }>(cancellationsPath),
  createCancellation: (input: CancellationInput) =>
    request<CancellationRecord>(cancellationsPath, { method: "POST", body: JSON.stringify(input) }),
  updateCancellation: (id: string, input: CancellationInput) =>
    request<void>(`${cancellationsPath}/${encodeURIComponent(id)}`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteCancellation: (id: string) => request<void>(`${cancellationsPath}/${encodeURIComponent(id)}`, { method: "DELETE" }),

  listProjects: () => request<Project[]>(projectsPath),
  getProject: (id: string) => request<ProjectDetail>(`${projectsPath}/${encodeURIComponent(id)}`),
  createProject: (input: ProjectInput, files?: PhotoFiles) =>
    saveProjectForm<Project>("", "POST", input, files),
  updateProject: (id: string, input: ProjectInput & { version: number }, files?: PhotoFiles) =>
    saveProjectForm("/" + id, "PATCH", input, files),
  deleteProject: (id: string) => projectMutation(`/${id}`, "DELETE"),
  createProjectTask: (id: string, input: ProjectTaskInput & { author: string }, files?: PhotoFiles) =>
    saveProjectForm(`/${id}/tasks`, "POST", input, files),
  updateProjectTask: (id: string, taskId: string, input: ProjectTaskInput & { author: string; version: number }, files?: PhotoFiles) =>
    saveProjectForm(`/${id}/tasks/${taskId}`, "PATCH", input, files),
  deleteProjectTask: (id: string, taskId: string) => projectMutation(`/${id}/tasks/${taskId}`, "DELETE"),
  reorderProjectTasks: (id: string, before: string[], after: string[]) =>
    projectMutation(`/${id}/order`, "PATCH", { before, after }),
  commentOnProjectTask: (id: string, taskId: string, author: string, body: string) =>
    projectMutation(`/${id}/tasks/${taskId}/comments`, "POST", { author, body }),
  uploadProjectPhoto: (id: string, taskId: string, author: string, file: File) =>
    request<void>(`${projectsPath}/${id}/tasks/${taskId}/photos`, {
      method: "POST",
      headers: { "Content-Type": file.type, "X-File-Name": encodeURIComponent(file.name), "X-Project-Author": encodeURIComponent(author) },
      body: file,
    }),

  me: () => request<UserDTO>("/api/me"),
  logout: () => request<{ ok: true }>("/api/auth/logout", { method: "POST" }),

  listPages: (opts: { trash?: boolean } = {}) =>
    request<{ pages: PageSummaryDTO[] }>(`/api/pages${opts.trash ? "?trash=1" : ""}`),
  listPageCategories: () => request<{ categories: PageCategoryDTO[] }>("/api/page-categories"),
  createPageCategory: (label: string, color: string) =>
    request<PageCategoryDTO>("/api/page-categories", { method: "POST", body: JSON.stringify({ label, color }) }),
  deletePageCategory: (key: string) => request<{ ok: true }>(`/api/page-categories/${encodeURIComponent(key)}`, { method: "DELETE" }),
  listMenuLabels: () => request<{ labels: Partial<Record<MenuKey, string>> }>("/api/menu-labels"),
  setMenuLabel: (key: MenuKey, label: string | null) =>
    request<{ ok: true }>(`/api/menu-labels/${key}`, { method: "PUT", body: JSON.stringify({ label }) }),
  renamePageCategory: (key: string, label: string) =>
    request<{ ok: true }>(`/api/page-categories/${encodeURIComponent(key)}`, { method: "PATCH", body: JSON.stringify({ label }) }),
  setPageCategoryShortcuts: (key: string, shortcuts: CategoryShortcut[], order: PageCategoryDTO["shortcutOrder"]) =>
    request<{ ok: true }>(`/api/page-categories/${encodeURIComponent(key)}/shortcuts`, {
      method: "PUT",
      body: JSON.stringify({ shortcuts, order }),
    }),
  reorderPageCategories: (keys: string[]) =>
    request<{ ok: true }>("/api/page-categories/reorder", { method: "PATCH", body: JSON.stringify({ keys }) }),
  createPage: (input: {
    parentId?: string | null;
    title?: string;
    category?: PageCategory | null;
    description?: string | null;
    authorName?: string;
    tags?: string[];
    orderKey?: number;
  }) => request<PageDetailDTO>("/api/pages", {
    method: "POST",
    body: JSON.stringify({ ...input, authorName: input.authorName || storedGuestName() }),
  }),
  getPage: (id: string) => request<PageDetailDTO>(`/api/pages/${id}`),
  updatePageMeta: (
    id: string,
    input: {
      expectedVersion: number;
      guestName?: string;
      title?: string;
      status?: HandoffStatus;
      assigneeId?: string | null;
      dueDate?: string | null;
      endDate?: string | null;
      startTime?: string | null;
      endTime?: string | null;
      allDay?: boolean;
      tags?: string[];
      parentId?: string | null;
      orderKey?: number;
      textColor?: string | null;
      highlightColor?: string | null;
      category?: PageCategory | null;
      description?: string | null;
    },
  ) => request<PageDetailDTO>(`/api/pages/${id}`, {
    method: "PATCH",
    body: JSON.stringify({ ...input, guestName: input.guestName || storedGuestName() }),
  }),
  updatePageContent: (id: string, expectedVersion: number, content: PageContent, guestName?: string) =>
    request<PageDetailDTO>(`/api/pages/${id}/content`, {
      method: "PATCH",
      body: JSON.stringify({ expectedVersion, content, guestName: guestName || storedGuestName() }),
    }),
  deletePage: (id: string, guestName?: string) =>
    request<{ ok: true }>(`/api/pages/${id}${guestName ? `?guestName=${encodeURIComponent(guestName)}` : ""}`, { method: "DELETE" }),
  restorePage: (id: string) => request<{ ok: true }>(`/api/pages/${id}/restore`, { method: "POST" }),

  getSecretValue: (pageId: string, blockId: string) =>
    request<{ value: string }>(`/api/pages/${pageId}/secrets/${blockId}`),
  setSecretValue: (pageId: string, blockId: string, value: string) =>
    request<{ ok: true }>(`/api/pages/${pageId}/secrets/${blockId}`, { method: "PUT", body: JSON.stringify({ value }) }),

  listAttachments: (pageId: string) => request<{ attachments: AttachmentDTO[] }>(`/api/pages/${pageId}/attachments`),
  deleteAttachment: (id: string) => request<{ ok: true }>(`/api/attachments/${id}`, { method: "DELETE" }),

  listComments: (pageId: string) => request<{ comments: CommentDTO[] }>(`/api/pages/${pageId}/comments`),
  createComment: (pageId: string, body: string, authorName?: string) =>
    request<CommentDTO>(`/api/pages/${pageId}/comments`, { method: "POST", body: JSON.stringify({ body, authorName }) }),

  listQuestions: (pageId: string) =>
    request<{ questions: InlineQuestionDTO[] }>(`/api/pages/${pageId}/questions`),
  createQuestion: (pageId: string, input: { body: string; blockId?: string | null; blockLabel?: string | null }) =>
    request<{ id: string }>(`/api/pages/${pageId}/questions`, { method: "POST", body: JSON.stringify(input) }),
  setQuestionResolved: (pageId: string, questionId: string, resolved: boolean) =>
    request<{ ok: true }>(`/api/pages/${pageId}/questions/${questionId}`, {
      method: "PATCH",
      body: JSON.stringify({ resolved }),
    }),
  getOnboardingProgress: (pageId: string) =>
    request<{ completedBlockIds: string[] }>(`/api/pages/${pageId}/onboarding-progress`),
  setOnboardingProgress: (pageId: string, blockId: string, completed: boolean) =>
    request<{ ok: true }>(`/api/pages/${pageId}/onboarding-progress`, {
      method: "PUT",
      body: JSON.stringify({ blockId, completed }),
    }),

  listHistory: (pageId: string) => request<{ history: StatusHistoryDTO[] }>(`/api/pages/${pageId}/history`),

  listTeamMembers: () => request<{ members: TeamMemberDTO[] }>("/api/team/members"),

  listActivityFeed: (guestName: string, history = false, since?: string) =>
    request<{ items: ActivityFeedItemDTO[]; version?: string }>(`/api/activity?guestName=${encodeURIComponent(guestName)}${history ? "&history=true" : since ? "&since=" + encodeURIComponent(since) : ""}`),
  ackActivity: (id: string, guestName: string) =>
    request<{ ok: true }>(`/api/activity/${id}/ack`, { method: "POST", body: JSON.stringify({ guestName }) }),
  ackAllActivity: (guestName: string, through?: string) =>
    request<{ ok: true }>("/api/activity/ack-all", { method: "POST", body: JSON.stringify({ guestName, through }) }),

  listGuestColors: () => request<{ colors: { name: string; color: string }[] }>("/api/guest-colors"),
  setGuestColor: (name: string, color: string | null) =>
    request<{ colors: { name: string; color: string }[] }>("/api/guest-colors", { method: "PUT", body: JSON.stringify({ name, color }) }),

  search: (q: string) => request<{ pages: PageSummaryDTO[]; attachments: AttachmentDTO[] }>(`/api/search?q=${encodeURIComponent(q)}`),

  aiStatus: (offset = 0) => request<AiStatus>(`/api/ai/status?offset=${offset}`),
  aiAsk: (question: string) => request<AiAnswer>("/api/ai/ask", { method: "POST", body: JSON.stringify({ question }) }),
  aiProcess: () => request<{ worked: boolean }>("/api/ai/process", { method: "POST" }),
  aiRetry: (id: string) => request<{ ok: true }>(`/api/ai/sources/${encodeURIComponent(id)}/retry`, { method: "POST" }),

  driveSync: () => request<{ status: string; filesAdded: number; filesUpdated: number; filesSkipped: number; errorMessage: string | null }>(
    "/api/drive/sync",
    { method: "POST" },
  ),
  driveSyncStatus: () => request<{ state: unknown; logs: unknown[] }>("/api/drive/sync/status"),

  adminListUsers: () => request<{ users: UserDTO[] }>("/api/admin/users"),
  adminInvite: (email: string, role: Role) =>
    request<UserDTO>("/api/admin/users/invite", { method: "POST", body: JSON.stringify({ email, role }) }),
  adminSetRole: (id: string, role: Role) =>
    request<{ ok: true }>(`/api/admin/users/${id}/role`, { method: "PATCH", body: JSON.stringify({ role }) }),
  adminSetActive: (id: string, isActive: boolean) =>
    request<{ ok: true }>(`/api/admin/users/${id}/active`, { method: "PATCH", body: JSON.stringify({ isActive }) }),

  listHandoverNotices: (since?: string) => request<{ notices: HandoverNoticeDTO[]; version?: string }>(since ? "/api/handover?since=" + encodeURIComponent(since) : "/api/handover"),
  createHandoverNotice: (input: {
    noticeDate: string;
    noticeTime: string;
    fromName: string;
    reference: string;
    category: HandoverCategory;
    body: string;
  }) => request<HandoverNoticeDTO>("/api/handover", { method: "POST", body: JSON.stringify(input) }),
  updateHandoverNotice: (
    id: string,
    input: {
      noticeDate: string;
      noticeTime: string;
      fromName: string;
      reference: string;
      category: HandoverCategory;
      body: string;
    },
  ) => request<HandoverNoticeDTO>(`/api/handover/${id}`, { method: "PATCH", body: JSON.stringify(input) }),
  setHandoverNoticeDone: (id: string, input: { isDone: boolean; completedBy?: string }) =>
    request<HandoverNoticeDTO>(`/api/handover/${id}/done`, { method: "PATCH", body: JSON.stringify(input) }),
  setHandoverNoticeAck: (id: string, input: { name: string; acked: boolean }) =>
    request<HandoverNoticeDTO>(`/api/handover/${id}/ack`, { method: "PATCH", body: JSON.stringify(input) }),
  deleteHandoverNotice: (id: string) => request<{ ok: true }>(`/api/handover/${id}`, { method: "DELETE" }),
  createHandoverComment: (id: string, body: string, authorName?: string) =>
    request<HandoverCommentDTO>(`/api/handover/${id}/comments`, { method: "POST", body: JSON.stringify({ body, authorName }) }),
  deleteHandoverPhoto: (id: string) => request<{ ok: true }>(`/api/handover/photos/${id}`, { method: "DELETE" }),
  listHandoverAckRoster: () => request<{ names: string[] }>("/api/handover/ack-roster"),
  setHandoverAckRoster: (names: string[]) =>
    request<{ names: string[] }>("/api/handover/ack-roster", { method: "PUT", body: JSON.stringify({ names }) }),
};

/**
 * Uploads a single file with progress reporting via XHR (fetch has no
 * upload-progress event). Streams from the browser's perspective; the
 * Worker on the other end streams it straight through to Drive/R2.
 */
export function uploadAttachment(
  pageId: string,
  file: File,
  opts: { idempotencyKey: string; guestName?: string; onProgress?: (pct: number) => void; signal?: AbortSignal },
): Promise<AttachmentDTO> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/pages/${pageId}/attachments`);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
    xhr.setRequestHeader("X-Idempotency-Key", opts.idempotencyKey);
    if (opts.guestName) xhr.setRequestHeader("X-Guest-Name", encodeURIComponent(opts.guestName));
    const csrf = readCookie("th_csrf");
    if (csrf) xhr.setRequestHeader("X-CSRF-Token", csrf);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && opts.onProgress) opts.onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body: any = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body as AttachmentDTO);
      } else {
        reject(new ApiClientError(xhr.status, body?.error ?? "error", body?.message ?? "업로드에 실패했습니다."));
      }
    };
    xhr.onerror = () => reject(new ApiClientError(0, "network_error", "네트워크 오류로 업로드에 실패했습니다."));
    xhr.onabort = () => reject(new ApiClientError(0, "aborted", "업로드가 취소되었습니다."));
    if (opts.signal) {
      opts.signal.addEventListener("abort", () => xhr.abort());
    }
    xhr.send(file);
  });
}

/** Same XHR-with-progress pattern as uploadAttachment, targeting a handover notice's photo endpoint instead of a page's. */
export function uploadHandoverPhoto(
  noticeId: string,
  file: File,
  opts: { onProgress?: (pct: number) => void; signal?: AbortSignal } = {},
): Promise<HandoverPhotoDTO> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `/api/handover/${noticeId}/photos`);
    xhr.withCredentials = true;
    xhr.setRequestHeader("Content-Type", file.type || "application/octet-stream");
    xhr.setRequestHeader("X-File-Name", encodeURIComponent(file.name));
    const csrf = readCookie("th_csrf");
    if (csrf) xhr.setRequestHeader("X-CSRF-Token", csrf);

    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && opts.onProgress) opts.onProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      let body: any = null;
      try {
        body = JSON.parse(xhr.responseText);
      } catch {
        /* ignore */
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(body as HandoverPhotoDTO);
      } else {
        reject(new ApiClientError(xhr.status, body?.error ?? "error", body?.message ?? "사진 업로드에 실패했습니다."));
      }
    };
    xhr.onerror = () => reject(new ApiClientError(0, "network_error", "네트워크 오류로 업로드에 실패했습니다."));
    xhr.onabort = () => reject(new ApiClientError(0, "aborted", "업로드가 취소되었습니다."));
    if (opts.signal) {
      opts.signal.addEventListener("abort", () => xhr.abort());
    }
    xhr.send(file);
  });
}
