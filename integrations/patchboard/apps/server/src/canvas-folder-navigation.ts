import { z } from "zod";
import type { Db, JsonValue } from "jazz-tools";
import { canvasEntityIdPattern, checkAccess, listCanvasEntities, resolveCanvasFolderPath } from "./canvas-entity-service.ts";

const entityId = z.string().regex(canvasEntityIdPattern);
export const navigateFolderInput = z.object({
  target: z.union([z.literal("root"), z.literal("up"), entityId]),
  current_folder: entityId.nullable().optional(),
}).strict();

const title = (field: JsonValue | undefined) =>
  field && typeof field === "object" && !Array.isArray(field) && typeof field.markdown === "string" ? field.markdown : "";

/** Resolve a caller-local destination and list its committed children; no global cursor. */
export async function navigateCanvasFolder(db: Db, boardId: string, actorId: string, input: z.infer<typeof navigateFolderInput>) {
  await checkAccess(db, boardId, actorId, false);
  const path = await resolveCanvasFolderPath(db, boardId,
    input.target === "root" ? null : input.target === "up" ? input.current_folder ?? null : input.target);
  if (input.target === "up") path.pop();
  const folderId = path.at(-1)?.id ?? null;
  const children = (await listCanvasEntities(db, boardId, actorId))
    .filter(entity => (entity.payload.parentId ?? null) === folderId)
    .map(entity => {
      const style = entity.payload.style;
      return { id: entity.id, kind: entity.kind, version: entity.version,
        type: style && typeof style === "object" && !Array.isArray(style) ? style.type ?? null : null,
        title: title(entity.payload.label) };
    }).sort((a, b) => a.id.localeCompare(b.id));
  return { folder_id: folderId, parent_id: path.at(-2)?.id ?? null,
    breadcrumb: path.map(entity => ({ id: entity.id, title: title(entity.payload.label) })),
    children };
}
