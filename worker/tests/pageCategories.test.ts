import { expect, it } from "vitest";
import { createTestDb } from "./helpers/fakeD1";
import { createPageCategory, listPageCategories, setPageCategoryShortcuts } from "../db/pageCategories";

it("stores shortcuts per category and ignores unknown categories", async () => {
  const db = createTestDb();
  await db.prepare("INSERT INTO teams (id, name) VALUES ('team', 'Team'), ('other', 'Other')").run();
  const created = await createPageCategory(db, "team", "건물관리", "#2563eb");
  expect(created.shortcuts).toEqual([]);

  expect(await setPageCategoryShortcuts(db, "team", "operations", ["project", "handover", "project"])).toBe(true);
  const shortcuts = async (team: string) => Object.fromEntries((await listPageCategories(db, team)).map((c) => [c.key, c.shortcuts]));
  expect(await shortcuts("team")).toMatchObject({ operations: ["handover", "project"], reception: [], [created.key]: [] });
  expect(await shortcuts("other")).toMatchObject({ operations: [] });
  expect(await setPageCategoryShortcuts(db, "team", "missing", ["project"])).toBe(false);
});
