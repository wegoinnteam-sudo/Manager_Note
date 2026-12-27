import type { Context } from "hono";
import type { AppBindings } from "../types";
import { getTeamFolderIds } from "../drive/folders";
import { deleteFilePermanently, uploadFileStreaming } from "../drive/client";
import { Errors } from "./errors";

type StoredPhoto = { id: string; name: string; target: string; driveId: string; mime: string };
type Upload = { target: string; file: File };
const limit = 15 * 1024 * 1024;

export function storedPhotos(data: string): StoredPhoto[] {
  return JSON.parse(data)._photos ?? [];
}

export function publicPhotos(data: string) {
  return storedPhotos(data).map(({ id, name, target }) => ({ id, name, target }));
}

export async function readProjectForm(c: Context<AppBindings>) {
  const uploads: Upload[] = [];
  if (!c.req.header("content-type")?.startsWith("multipart/form-data")) {
    return { fields: await c.req.json(), uploads };
  }
  if (Number(c.req.header("content-length")) > limit + 512 * 1024) throw Errors.payloadTooLarge();
  const form = await c.req.raw.formData();
  let size = 0;
  for (const [target, file] of form.entries() as IterableIterator<[string, string | File]>) {
    if (target === "fields") continue;
    if (typeof file === "string" || !file.size || !/^image\/(png|jpeg|gif|webp)$/.test(file.type)) {
      throw Errors.badRequest("JPG, PNG, GIF, WebP 사진을 선택해 주세요.");
    }
    size += file.size;
    if (size > limit) throw Errors.payloadTooLarge();
    uploads.push({ target, file });
  }
  try {
    return { fields: JSON.parse(String(form.get("fields"))), uploads };
  } catch {
    throw Errors.badRequest("저장할 내용을 확인해 주세요.");
  }
}

// Only publish Drive uploads after a successful version-checked write.
export async function saveWithPhotos(
  c: Context<AppBindings>, fields: object, uploads: Upload[], previous: string | undefined,
  write: (data: string) => Promise<void>,
) {
  const targets = new Set(["main"]);
  if ("subtasks" in fields && Array.isArray(fields.subtasks)) {
    for (const item of fields.subtasks) targets.add(item.id);
  }
  if (uploads.some(({ target }) => !targets.has(target))) throw Errors.badRequest("사진을 연결할 항목이 없습니다.");
  const existing = previous ? storedPhotos(previous) : [];
  const added: StoredPhoto[] = [];
  const cleanup = async (photo: StoredPhoto) => {
    try { await deleteFilePermanently(c.env, photo.driveId); }
    catch { console.warn("Project attachment cleanup failed"); }
  };
  try {
    if (uploads.length) {
      const folders = await getTeamFolderIds(c.env);
      for (const { file, target } of uploads) {
        const name = file.name.slice(0, 255);
        const uploaded = await uploadFileStreaming(c.env, {
          name, mimeType: file.type, sizeBytes: file.size, body: file.stream(), parentFolderId: folders.Attachments,
        });
        added.push({ id: crypto.randomUUID(), name, target, driveId: uploaded.id, mime: file.type });
      }
    }
    // Removing a checklist entry must not permanently delete its photos.
    const kept = existing.map(p => targets.has(p.target) ? p : { ...p, target: "main" });
    const photos = [...kept, ...added];
    await write(JSON.stringify({ ...fields, _photos: photos }));
  } catch (error) {
    await Promise.all(added.map(cleanup));
    throw error;
  }
  return added.map(({ id, name, target }) => ({ id, name, target }));
}
