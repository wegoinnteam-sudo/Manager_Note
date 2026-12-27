-- Shortcuts to other screens (인수인계 / 프로젝트 / 취소확인) pinned to a
-- Wegoinn DB category: a JSON array of CategoryShortcut keys (shared/types.ts).
ALTER TABLE page_categories ADD COLUMN shortcuts TEXT NOT NULL DEFAULT '[]';
