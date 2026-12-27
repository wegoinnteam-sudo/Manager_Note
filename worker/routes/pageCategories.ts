import { Hono } from "hono";
import { z } from "zod";
import type { AppBindings } from "../types";
import { requireAuth, requireRole } from "../middleware/rbac";
import { CATEGORY_SHORTCUTS } from "../../shared/types";
import { Errors } from "../lib/errors";
import {
  createPageCategory,
  deletePageCategory,
  listPageCategories,
  renamePageCategory,
  reorderPageCategories,
  setPageCategoryShortcuts,
} from "../db/pageCategories";

export const pageCategoriesRoute = new Hono<AppBindings>();

pageCategoriesRoute.use("*", requireAuth);

pageCategoriesRoute.get("/", async (c) => {
  return c.json({ categories: await listPageCategories(c.env.DB, c.var.teamId) });
});

pageCategoriesRoute.post("/", requireRole("editor"), async (c) => {
  const body = z
    .object({
      label: z.string().trim().min(1).max(60),
      color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default("#6b7280"),
    })
    .parse(await c.req.json());
  return c.json(await createPageCategory(c.env.DB, c.var.teamId, body.label, body.color), 201);
});

pageCategoriesRoute.patch("/reorder", requireRole("editor"), async (c) => {
  const body = z.object({ keys: z.array(z.string()).min(1).max(100) }).parse(await c.req.json());
  await reorderPageCategories(c.env.DB, c.var.teamId, body.keys);
  return c.json({ ok: true });
});

pageCategoriesRoute.patch("/:key", requireRole("editor"), async (c) => {
  const body = z.object({ label: z.string().trim().min(1).max(60) }).parse(await c.req.json());
  const result = await renamePageCategory(c.env.DB, c.var.teamId, c.req.param("key"), body.label);
  if (result === "not_found") throw Errors.notFound("카테고리를 찾을 수 없습니다.");
  if (result === "duplicate") throw Errors.conflict("같은 이름의 카테고리가 이미 있습니다.");
  return c.json({ ok: true });
});

pageCategoriesRoute.put("/:key/shortcuts", requireRole("editor"), async (c) => {
  const body = z
    .object({
      shortcuts: z.array(z.enum(CATEGORY_SHORTCUTS)).max(10),
      order: z.record(z.enum(CATEGORY_SHORTCUTS), z.number().finite()).optional(),
    })
    .parse(await c.req.json());
  const ok = await setPageCategoryShortcuts(c.env.DB, c.var.teamId, c.req.param("key"), body.shortcuts, body.order);
  if (!ok) throw Errors.notFound("카테고리를 찾을 수 없습니다.");
  return c.json({ ok: true });
});

pageCategoriesRoute.delete("/:key", requireRole("editor"), async (c) => {
  await deletePageCategory(c.env.DB, c.var.teamId, c.req.param("key"));
  return c.json({ ok: true });
});
