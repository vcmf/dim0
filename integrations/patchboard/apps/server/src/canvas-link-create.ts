import { z } from "zod";
import type { Db } from "jazz-tools";
import template from "@patchboard/jazz-schema/canvas-link-template.json" with { type: "json" };
import { canvasEntityIdPattern, createCanvasEntity, type CanvasPayload } from "./canvas-entity-service.ts";

const id = z.string().regex(canvasEntityIdPattern);
const arrowhead = z.enum(["none", "arrow", "barb", "arrow-filled"]);
export const createLinkInput = z.object({
  id, source_id: id, target_id: id, label: z.string().max(2000).optional(),
  path_style: z.enum(["bezier", "straight", "polyline"]).optional(),
  source_arrowhead: arrowhead.optional(), target_arrowhead: arrowhead.optional(),
}).strict();

/** Use canonical native link defaults; renderer attaches unspecified ends at node centers. */
export function createCanvasLink(db: Db, boardId: string, actorId: string, input: z.infer<typeof createLinkInput>) {
  const { id, source_id, target_id, label, path_style, source_arrowhead, target_arrowhead } = createLinkInput.parse(input);
  const payload = {
    ...structuredClone(template), id, graphUid: boardId, createdAt: new Date().toISOString(),
    source: source_id, target: target_id,
    ...(label !== undefined ? { label: { markdown: label } } : {}),
    style: {
      ...template.style,
      pathStyle: path_style ?? template.style.pathStyle,
      sourceArrowhead: source_arrowhead ?? template.style.sourceArrowhead,
      targetArrowhead: target_arrowhead ?? template.style.targetArrowhead,
    },
  } satisfies CanvasPayload;
  return createCanvasEntity(db, { boardId, actorId, kind: "link", payload, inferLinkParent: true });
}
