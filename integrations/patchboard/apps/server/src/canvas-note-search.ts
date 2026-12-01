import type { Db, JsonValue } from "jazz-tools";
import { z } from "zod";
import { app } from "@patchboard/jazz-schema";
import { checkAccess, projectCanvasEntity } from "./canvas-entity-service.ts";

export const searchInput = z.object({
  board_id: z.string().uuid(),
  query: z.string().trim().min(1).max(200),
  offset: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER - 24).optional(),
}).strict();

const markdown = (field: JsonValue | undefined): string => {
  if (field && typeof field === "object" && !Array.isArray(field) && typeof field.markdown === "string")
    return field.markdown;
  return "";
};

/** Page over nodes, including nested folders. A page may contain zero matches and a continuation. */
export async function searchCanvasNotes(db: Db, actorId: string, input: z.infer<typeof searchInput>) {
  await checkAccess(db, input.board_id, actorId, false);
  const offset = input.offset ?? 0;
  const size = 24;
  const rows = await db.all(app.canvasEntities.where({boardId: input.board_id, kind: "node"})
    .orderBy("id", "asc").offset(offset).limit(size + 1));
  const needle = input.query.toLowerCase();
  const matches = rows.slice(0, size).flatMap(row => {
    const {id, payload, version} = projectCanvasEntity(row);
    const label = markdown(payload.label);
    const body = markdown(payload.content);
    const hit = body.toLowerCase().indexOf(needle);
    if (hit < 0 && !label.toLowerCase().includes(needle) && !id.toLowerCase().includes(needle)) return [];
    const start = Math.max(0, hit - 40);
    return [{id, version, title: label.slice(0, 160), snippet: body.slice(start, start + 200),
      parent_id: typeof payload.parentId === "string" ? payload.parentId : null}];
  });
  return {matches, next_offset: rows.length > size ? offset + size : null};
}
