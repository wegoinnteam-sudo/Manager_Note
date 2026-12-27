-- Team-chosen names for the fixed sidebar menus (MENU_KEYS in shared/types.ts).
-- No row means the menu keeps its built-in name.
CREATE TABLE menu_labels (
  team_id TEXT NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  PRIMARY KEY (team_id, key)
);
