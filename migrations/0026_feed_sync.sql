-- Revisions for the shared workspace. Keep creation separate from later edits.
CREATE TABLE feed_versions (id INTEGER PRIMARY KEY, activity INTEGER NOT NULL, handover INTEGER NOT NULL);
INSERT INTO feed_versions VALUES (1, 1, 1);

CREATE TABLE activity_latest (
  team_id TEXT NOT NULL, page_id TEXT NOT NULL, author TEXT NOT NULL,
  creation INTEGER NOT NULL, activity_id TEXT NOT NULL REFERENCES activity_logs(id) ON DELETE CASCADE,
  PRIMARY KEY(team_id, page_id, author, creation)
);
CREATE INDEX latest_log ON activity_latest(activity_id);

INSERT INTO activity_latest
SELECT team_id, page_id, author, creation, id FROM (
  SELECT *, ROW_NUMBER() OVER (
    PARTITION BY team_id, page_id, author, creation ORDER BY seq DESC
  ) AS position FROM (
    SELECT id, team_id, page_id, rowid AS seq,
      COALESCE('name:' || actor_name, 'id:' || actor_id) AS author,
      action = 'page.created' AS creation
    FROM activity_logs WHERE page_id IS NOT NULL AND actor_id IS NOT NULL
      AND action IN ('page.created','content.updated','page.updated','status.changed','attachment.uploaded')
  )
) WHERE position = 1;

CREATE TRIGGER latest_edit AFTER INSERT ON activity_logs
WHEN NEW.page_id IS NOT NULL AND NEW.actor_id IS NOT NULL
  AND NEW.action IN ('page.created','content.updated','page.updated','status.changed','attachment.uploaded')
BEGIN
  INSERT INTO activity_latest VALUES (NEW.team_id, NEW.page_id,
    COALESCE('name:' || NEW.actor_name, 'id:' || NEW.actor_id), NEW.action = 'page.created', NEW.id)
  ON CONFLICT(team_id,page_id,author,creation) DO UPDATE SET activity_id = excluded.activity_id;
  UPDATE feed_versions SET activity = activity + 1;
END;
CREATE TRIGGER page_visibility AFTER UPDATE OF is_deleted ON pages
WHEN NEW.is_deleted <> OLD.is_deleted BEGIN
  UPDATE feed_versions SET activity = activity + 1;
END;

-- The empty page key represents "ack all". Resolve the stable ID back to
-- rowid at read time so VACUUM does not leave stale numeric cutoffs.
CREATE TABLE activity_seen (
  team_id TEXT NOT NULL, guest_name TEXT NOT NULL, page_key TEXT NOT NULL,
  through_id TEXT NOT NULL, PRIMARY KEY(team_id,guest_name,page_key)
);
CREATE TRIGGER sync_handover_notices_INSERT AFTER INSERT ON handover_notices BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_notice_comments_INSERT AFTER INSERT ON handover_notice_comments BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_notice_photos_INSERT AFTER INSERT ON handover_notice_photos BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_notice_acks_INSERT AFTER INSERT ON handover_notice_acks BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_ack_roster_INSERT AFTER INSERT ON handover_ack_roster BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_notices_UPDATE AFTER UPDATE ON handover_notices BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_notice_comments_UPDATE AFTER UPDATE ON handover_notice_comments BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_notice_photos_UPDATE AFTER UPDATE ON handover_notice_photos BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_notice_acks_UPDATE AFTER UPDATE ON handover_notice_acks BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_ack_roster_UPDATE AFTER UPDATE ON handover_ack_roster BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_notices_DELETE AFTER DELETE ON handover_notices BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_notice_comments_DELETE AFTER DELETE ON handover_notice_comments BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_notice_photos_DELETE AFTER DELETE ON handover_notice_photos BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_notice_acks_DELETE AFTER DELETE ON handover_notice_acks BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
CREATE TRIGGER sync_handover_ack_roster_DELETE AFTER DELETE ON handover_ack_roster BEGIN
  UPDATE feed_versions SET handover = handover + 1;
END;
