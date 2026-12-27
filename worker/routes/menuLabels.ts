import { Hono } from "hono";
import { z } from "zod";
import type { AppBindings } from "../types";
import { MENU_KEYS } from "../../shared/types";
import { requireAuth, requireRole } from "../middleware/rbac";
import { listMenuLabels, setMenuLabel } from "../db/menuLabels";

export const menuLabelsRoute = new Hono<AppBindings>();

menuLabelsRoute.use("*", requireAuth);

menuLabelsRoute.get("/", async (c) => c.json({ labels: await listMenuLabels(c.env.DB, c.var.teamId) }));

menuLabelsRoute.put("/:key", requireRole("editor"), async (c) => {
  const key = z.enum(MENU_KEYS).parse(c.req.param("key"));
  const body = z.object({ label: z.string().trim().min(1).max(60).nullable() }).parse(await c.req.json());
  await setMenuLabel(c.env.DB, c.var.teamId, key, body.label);
  return c.json({ ok: true });
});
