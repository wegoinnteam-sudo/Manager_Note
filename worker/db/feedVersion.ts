import type { Env } from "../types";

// Read before the list query. A concurrent change can only cause an extra fetch.
export async function feedVersion(db: Env["DB"], kind: "activity" | "handover") {
  const row = await db.prepare("SELECT activity, handover FROM feed_versions WHERE id = 1")
    .first<{ activity: number; handover: number }>();
  if (!row) throw new Error("Missing feed revision");
  return String(row[kind]);
}
