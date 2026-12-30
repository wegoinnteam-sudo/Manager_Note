import type { Env } from "../types";
import { newId } from "../lib/ids";

export async function logActivity(
  db: Env["DB"],
  params: {
    teamId: string;
    pageId: string | null;
    actorId: string | null;
    action: string;
    metadata?: Record<string, unknown>;
    // The display name the visitor typed locally (useGuestIdentity). Most
    // visitors share one "공용 편집자" login (see worker/middleware/session.ts),
    // so actorId alone usually can't tell two real people apart — this is
    // what listActivityFeed/ackActivity actually key "who is this" on.
    actorName?: string | null;
  },
): Promise<void> {
  await db
    .prepare(
      "INSERT INTO activity_logs (id, team_id, page_id, actor_id, actor_name, action, metadata_json) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
    )
    .bind(
      newId("log"),
      params.teamId,
      params.pageId,
      params.actorId,
      params.actorName?.trim() || null,
      params.action,
      JSON.stringify(params.metadata ?? {}),
    )
    .run();
}

export interface ActivityLogRow {
  id: string;
  team_id: string;
  page_id: string | null;
  actor_id: string | null;
  actor_name: string | null;
  action: string;
  metadata_json: string;
  created_at: string;
}

export async function listActivityForPage(db: Env["DB"], pageId: string, limit = 50): Promise<ActivityLogRow[]> {
  const { results } = await db
    .prepare("SELECT * FROM activity_logs WHERE page_id = ?1 ORDER BY created_at DESC LIMIT ?2")
    .bind(pageId, limit)
    .all<ActivityLogRow>();
  return results ?? [];
}

// Actions surfaced in the "Wegoinn DB" bottom activity bar — real edits
// someone else might want to be notified about. Reorders (orderKey/parentId
// only) and comment/question chatter are deliberately excluded as noise.
const FEED_ACTIONS = ["page.created", "content.updated", "page.updated", "status.changed", "attachment.uploaded"];
const HISTORY_ACTIONS = [...FEED_ACTIONS, "page.deleted", "attachment.deleted"];

// "Is this row the viewer's own edit?" Prefer the guest name (reliable even
// under the shared login); fall back to actor_id only for rows logged
// before actor_name existed, or if a caller somehow didn't send one.
const NOT_SELF_CLAUSE = `
  NOT (
    (a.actor_name IS NOT NULL AND a.actor_name = ?1)
    OR (a.actor_name IS NULL AND a.actor_id = ?2)
  )
`;

export interface ActivityFeedRow extends ActivityLogRow {
  acked: number;
  is_new?: number;
  page_title?: string;
  page_deleted?: number;
  page_content_json?: string | null;
}

export async function listActivityFeed(
  db: Env["DB"],
  teamId: string,
  viewer: { userId: string; guestName: string },
  limit = 100,
  includeAcknowledged = false,
): Promise<ActivityFeedRow[]> {
  if (includeAcknowledged) {
    const { results } = await db
      .prepare(
        `WITH ranked AS (
          SELECT a.*, a.rowid AS log_order, ROW_NUMBER() OVER (
            PARTITION BY a.page_id, a.actor_name, CASE WHEN a.actor_name IS NULL THEN a.actor_id END
            ORDER BY a.created_at DESC, a.rowid DESC
          ) AS edit_rank
          FROM activity_logs a
          INNER JOIN pages p ON p.id = a.page_id AND p.team_id = a.team_id
          WHERE a.team_id = ?
            AND a.actor_id IS NOT NULL
            AND a.action IN (${HISTORY_ACTIONS.map(() => "?").join(", ")})
        ), recent AS (
          SELECT * FROM ranked
          WHERE edit_rank = 1
          ORDER BY created_at DESC, log_order DESC
          LIMIT ?
        )
        SELECT a.*, p.title AS page_title, p.is_deleted AS page_deleted,
          pc.content_json AS page_content_json,
          CASE WHEN k.guest_name IS NOT NULL OR EXISTS (
            SELECT 1 FROM activity_seen s JOIN activity_logs mark ON mark.id = s.through_id
            WHERE s.team_id = a.team_id AND s.guest_name = ? AND s.page_key IN ('', a.page_id)
              AND mark.rowid >= a.log_order AND a.action IN ('page.created','content.updated','page.updated','status.changed','attachment.uploaded')
              AND (s.page_key <> '' OR ${NOT_SELF_CLAUSE.replaceAll("?1", "?").replaceAll("?2", "?")})
          ) THEN 1 ELSE 0 END AS acked
        FROM recent a
        INNER JOIN pages p ON p.id = a.page_id
        LEFT JOIN page_contents pc ON pc.page_id = a.page_id
        LEFT JOIN activity_acks k ON k.activity_id = a.id AND k.guest_name = ?
        ORDER BY a.created_at DESC, a.log_order DESC`,
      )
      .bind(teamId, ...HISTORY_ACTIONS, limit, viewer.guestName, viewer.guestName, viewer.userId, viewer.guestName)
      .all<ActivityFeedRow>();
    return results ?? [];
  }

  // Every save creates its own row (one per PATCH), so a page edited several
  // times before anyone acks piles up as that many "process" entries here.
  // Collapse those down to just the newest per page — the viewer wants to
  // see what changed since they last looked, not each intermediate save.
  // Done before LIMIT so one busy page can't push the others out.
  const { results } = await db
    .prepare(
      `WITH unacked AS (
         SELECT a.*, a.rowid AS log_order,
           ROW_NUMBER() OVER (PARTITION BY a.page_id ORDER BY a.created_at DESC, a.rowid DESC) AS edit_rank,
           MAX(a.action = 'page.created') OVER (PARTITION BY a.page_id) AS is_new
         FROM activity_latest l CROSS JOIN activity_logs a ON a.id = l.activity_id
         INNER JOIN pages p ON p.id = a.page_id AND p.team_id = a.team_id AND p.is_deleted = 0
         LEFT JOIN activity_acks k ON k.activity_id = a.id AND k.guest_name = ?1
         WHERE l.team_id = ?3 AND a.team_id = ?3
           AND a.actor_id IS NOT NULL
           AND k.guest_name IS NULL
           AND a.rowid > COALESCE((
             SELECT MAX(mark.rowid) FROM activity_seen s
             JOIN activity_logs mark ON mark.id = s.through_id
             WHERE s.team_id = ?3 AND s.guest_name = ?1 AND s.page_key IN ('', a.page_id)
           ), 0)
           AND ${NOT_SELF_CLAUSE}
           AND a.action IN (?4, ?5, ?6, ?7, ?8)
       )
       SELECT *, 0 AS acked FROM unacked
       WHERE edit_rank = 1
       ORDER BY created_at DESC, log_order DESC
       LIMIT ?9`,
    )
    .bind(viewer.guestName, viewer.userId, teamId, ...FEED_ACTIONS, limit)
    .all<ActivityFeedRow>();
  return results ?? [];
}

/** Returns false if the activity doesn't exist (or belongs to another team), so the route can 404. */
export async function ackActivity(
  db: Env["DB"],
  params: { activityId: string; teamId: string; guestName: string },
): Promise<boolean> {
  return saveCutoff(db, params.teamId, params.guestName, params.activityId, false);
}

export async function ackAllActivity(db: Env["DB"], teamId: string, viewer: { userId: string; guestName: string }, through?: string) {
  await saveCutoff(db, teamId, viewer.guestName, through, true);
}

// Keep the newest acknowledgement even when requests arrive out of order.
async function saveCutoff(db: Env["DB"], team: string, guest: string, through: string | undefined, all: boolean) {
  const row = await db.prepare(through
    ? "SELECT id, page_id FROM activity_logs WHERE team_id = ?1 AND id = ?2"
    : "SELECT id, page_id FROM activity_logs WHERE team_id = ?1 ORDER BY rowid DESC LIMIT 1")
    .bind(...(through ? [team, through] : [team])).first<{ id: string; page_id: string | null }>();
  if (!row || (!all && !row.page_id)) return false;
  await db.batch([
    db.prepare(`INSERT INTO activity_seen VALUES (?1, ?2, ?3, ?4)
      ON CONFLICT(team_id,guest_name,page_key) DO UPDATE SET through_id = excluded.through_id
      WHERE (SELECT rowid FROM activity_logs WHERE id = excluded.through_id) >
        COALESCE((SELECT rowid FROM activity_logs WHERE id = activity_seen.through_id), 0)`)
      .bind(team, guest, all ? "" : row.page_id, row.id),
    db.prepare("UPDATE feed_versions SET activity = activity + 1 WHERE id = 1"),
  ]);
  return true;
}
