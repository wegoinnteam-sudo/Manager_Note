import type { Env } from "../types";
import { CATEGORY_SHORTCUTS, type CategoryShortcut, type PageCategoryDTO } from "../../shared/types";
import { newId } from "../lib/ids";

const DEFAULTS = [
  ["reception", "Reception", "#2563eb"],
  ["cleaning", "Cleaning", "#16a34a"],
  ["operations", "운영(기타)", "#6b7280"],
  ["wegoinn2", "Wegoinn 2.0", "#ea580c"],
  ["marketing", "Marketing", "#9333ea"],
] as const;

async function ensureDefaults(db: Env["DB"], teamId: string) {
  await db.batch(
    DEFAULTS.map(([key, label, color], index) =>
      db
        .prepare(
          "INSERT OR IGNORE INTO page_categories (key, team_id, label, color, order_key) VALUES (?1, ?2, ?3, ?4, ?5)",
        )
        .bind(key, teamId, label, color, index),
    ),
  );
}

type ShortcutOrder = PageCategoryDTO["shortcutOrder"];

// Stored as [key, orderKey | null] pairs; plain keys are entries saved before
// shortcuts could be reordered.
function parseShortcuts(json: string): Pick<PageCategoryDTO, "shortcuts" | "shortcutOrder"> {
  const shortcuts: CategoryShortcut[] = [];
  const shortcutOrder: ShortcutOrder = {};
  try {
    const value: unknown = JSON.parse(json);
    for (const item of Array.isArray(value) ? value : []) {
      const [key, orderKey] = Array.isArray(item) ? item : [item, null];
      const shortcut = CATEGORY_SHORTCUTS.find((candidate) => candidate === key);
      if (!shortcut || shortcuts.includes(shortcut)) continue;
      shortcuts.push(shortcut);
      if (typeof orderKey === "number") shortcutOrder[shortcut] = orderKey;
    }
  } catch {
    /* ignore malformed data */
  }
  return { shortcuts, shortcutOrder };
}

export async function listPageCategories(db: Env["DB"], teamId: string): Promise<PageCategoryDTO[]> {
  await ensureDefaults(db, teamId);
  const { results } = await db
    .prepare("SELECT key, label, color, order_key, shortcuts FROM page_categories WHERE team_id = ?1 ORDER BY order_key, created_at")
    .bind(teamId)
    .all<{ key: string; label: string; color: string; order_key: number; shortcuts: string }>();
  return (results ?? []).map((row) => ({
    key: row.key,
    label: row.label,
    color: row.color,
    orderKey: row.order_key,
    ...parseShortcuts(row.shortcuts),
  }));
}

export async function createPageCategory(
  db: Env["DB"],
  teamId: string,
  label: string,
  color: string,
): Promise<PageCategoryDTO> {
  await ensureDefaults(db, teamId);
  const key = newId("category");
  const max = await db
    .prepare("SELECT COALESCE(MAX(order_key), -1) AS value FROM page_categories WHERE team_id = ?1")
    .bind(teamId)
    .first<{ value: number }>();
  const orderKey = (max?.value ?? -1) + 1;
  await db
    .prepare("INSERT INTO page_categories (key, team_id, label, color, order_key) VALUES (?1, ?2, ?3, ?4, ?5)")
    .bind(key, teamId, label, color, orderKey)
    .run();
  return { key, label, color, orderKey, shortcuts: [], shortcutOrder: {} };
}

/** Returns false if the category doesn't exist, so the route can 404. */
export async function setPageCategoryShortcuts(
  db: Env["DB"],
  teamId: string,
  key: string,
  shortcuts: CategoryShortcut[],
  order: ShortcutOrder = {},
): Promise<boolean> {
  const row = await db
    .prepare("UPDATE page_categories SET shortcuts = ?1 WHERE team_id = ?2 AND key = ?3 RETURNING key")
    .bind(JSON.stringify([...new Set(shortcuts)].map((shortcut) => [shortcut, order[shortcut] ?? null])), teamId, key)
    .first<{ key: string }>();
  return row !== null;
}

/** Changes only the display name; pages keep pointing at the unchanged key. */
export async function renamePageCategory(
  db: Env["DB"],
  teamId: string,
  key: string,
  label: string,
): Promise<"ok" | "not_found" | "duplicate"> {
  const taken = await db
    .prepare("SELECT key FROM page_categories WHERE team_id = ?1 AND label = ?2 AND key <> ?3")
    .bind(teamId, label, key)
    .first<{ key: string }>();
  if (taken) return "duplicate";
  const row = await db
    .prepare("UPDATE page_categories SET label = ?1 WHERE team_id = ?2 AND key = ?3 RETURNING key")
    .bind(label, teamId, key)
    .first<{ key: string }>();
  return row ? "ok" : "not_found";
}

// Removing a category never deletes pages — anything filed under it just
// falls back to "카테고리 없음" (category = NULL), same as any other page
// without a category.
export async function deletePageCategory(db: Env["DB"], teamId: string, key: string): Promise<void> {
  await db.batch([
    db.prepare("UPDATE pages SET category = NULL WHERE team_id = ?1 AND category = ?2").bind(teamId, key),
    db.prepare("DELETE FROM page_categories WHERE team_id = ?1 AND key = ?2").bind(teamId, key),
  ]);
}

export async function reorderPageCategories(db: Env["DB"], teamId: string, orderedKeys: string[]): Promise<void> {
  await db.batch(
    orderedKeys.map((key, index) =>
      db.prepare("UPDATE page_categories SET order_key = ?1 WHERE team_id = ?2 AND key = ?3").bind(index, teamId, key),
    ),
  );
}
