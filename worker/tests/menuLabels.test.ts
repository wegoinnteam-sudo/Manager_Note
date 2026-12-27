import { expect, it } from "vitest";
import { createTestDb } from "./helpers/fakeD1";
import { listMenuLabels, setMenuLabel } from "../db/menuLabels";

it("stores menu names per team and resets to the built-in name", async () => {
  const db = createTestDb();
  await db.prepare("INSERT INTO teams (id, name) VALUES ('team', 'Team'), ('other', 'Other')").run();
  await setMenuLabel(db, "team", "project", "업무");
  await setMenuLabel(db, "team", "project", "진행 업무");
  expect(await listMenuLabels(db, "team")).toEqual({ project: "진행 업무" });
  expect(await listMenuLabels(db, "other")).toEqual({});
  await setMenuLabel(db, "team", "project", null);
  expect(await listMenuLabels(db, "team")).toEqual({});
});
