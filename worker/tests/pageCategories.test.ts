import { expect, it } from "vitest";
import { createTestDb } from "./helpers/fakeD1";
import { createPageCategory, listPageCategories, renamePageCategory, setPageCategoryShortcuts } from "../db/pageCategories";

it("stores shortcuts per category and ignores unknown categories", async () => {
  const db = createTestDb();
  await db.prepare("INSERT INTO teams (id, name) VALUES ('team', 'Team'), ('other', 'Other')").run();
  const created = await createPageCategory(db, "team", "건물관리", "#2563eb");
  expect(created.shortcuts).toEqual([]);

  expect(await setPageCategoryShortcuts(db, "team", "operations", ["project", "handover", "project"])).toBe(true);
  const shortcuts = async (team: string) => Object.fromEntries((await listPageCategories(db, team)).map((c) => [c.key, c.shortcuts]));
  expect(await shortcuts("team")).toMatchObject({ operations: ["project", "handover"], reception: [], [created.key]: [] });
  expect(await shortcuts("other")).toMatchObject({ operations: [] });
  expect(await setPageCategoryShortcuts(db, "team", "missing", ["project"])).toBe(false);
});

it("keeps dragged shortcut positions and reads shortcuts saved before reordering existed", async () => {
  const db = createTestDb();
  await db.prepare("INSERT INTO teams (id, name) VALUES ('team', 'Team')").run();
  const operations = async () => (await listPageCategories(db, "team")).find((c) => c.key === "operations");
  await operations();
  await setPageCategoryShortcuts(db, "team", "operations", ["project", "handover"], { handover: 1.5 });
  expect(await operations()).toMatchObject({ shortcuts: ["project", "handover"], shortcutOrder: { handover: 1.5 } });
  await db.prepare("UPDATE page_categories SET shortcuts = '[\"cancellations\"]' WHERE key = 'operations'").run();
  expect(await operations()).toMatchObject({ shortcuts: ["cancellations"], shortcutOrder: {} });
});

it("renames a category, rejecting names already in use", async () => {
  const db = createTestDb();
  await db.prepare("INSERT INTO teams (id, name) VALUES ('team', 'Team')").run();
  await listPageCategories(db, "team");
  expect(await renamePageCategory(db, "team", "reception", "프론트")).toBe("ok");
  expect(await renamePageCategory(db, "team", "cleaning", "프론트")).toBe("duplicate");
  expect(await renamePageCategory(db, "team", "missing", "새 이름")).toBe("not_found");
  // Listing re-creates missing defaults; it must not undo a rename.
  expect((await listPageCategories(db, "team")).map((c) => c.label)).toEqual(["프론트", "Cleaning", "운영(기타)", "Wegoinn 2.0", "Marketing"]);
});
