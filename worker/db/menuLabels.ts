import type { Env } from "../types";
import { MENU_KEYS, type MenuKey } from "../../shared/types";

export async function listMenuLabels(db: Env["DB"], teamId: string): Promise<Partial<Record<MenuKey, string>>> {
  const { results } = await db
    .prepare("SELECT key, label FROM menu_labels WHERE team_id = ?1")
    .bind(teamId)
    .all<{ key: string; label: string }>();
  const labels: Partial<Record<MenuKey, string>> = {};
  for (const row of results ?? []) {
    const key = MENU_KEYS.find((candidate) => candidate === row.key);
    if (key) labels[key] = row.label;
  }
  return labels;
}

/** Null goes back to the built-in name. */
export async function setMenuLabel(db: Env["DB"], teamId: string, key: MenuKey, label: string | null): Promise<void> {
  if (label === null) {
    await db.prepare("DELETE FROM menu_labels WHERE team_id = ?1 AND key = ?2").bind(teamId, key).run();
    return;
  }
  await db
    .prepare(
      `INSERT INTO menu_labels (team_id, key, label) VALUES (?1, ?2, ?3)
       ON CONFLICT(team_id, key) DO UPDATE SET label = excluded.label`,
    )
    .bind(teamId, key, label)
    .run();
}
