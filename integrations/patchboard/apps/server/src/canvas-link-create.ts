import { z } from "zod";
import type { Db } from "jazz-tools";
import template from "@patchboard/jazz-schema/canvas-link-template.json" with { type: "json" };
import { connectorAnchorsInput } from "./canvas-artifact-schemas.ts";
import { flattenCanvasAnchor } from "./canvas-artifact.ts";
import { canvasEntityIdPattern, createCanvasEntity, CanvasInvalid, type CanvasPayload } from "./canvas-entity-service.ts";

const id = z.string().regex(canvasEntityIdPattern);
const arrowhead = z.enum(["none", "arrow", "barb", "arrow-filled"]);
export const createLinkInput = z.object({
  id, source_id: id.optional(), target_id: id.optional(), anchors:connectorAnchorsInput.optional(),
  parent_id:id.nullable().optional(), label: z.string().max(2000).optional(),
  path_style: z.enum(["bezier", "straight", "polyline"]).optional(),
  source_arrowhead: arrowhead.optional(), target_arrowhead: arrowhead.optional(),
}).strict();

/** Pure canonical native link defaults; renderer attaches unspecified ends at node centers. */
export function buildCanvasLinkPayload(boardId: string, input: z.infer<typeof createLinkInput>): CanvasPayload {
  const { id, source_id, target_id, anchors, parent_id, label, path_style, source_arrowhead, target_arrowhead } = createLinkInput.parse(input);
  if(anchors?(source_id!==undefined||target_id!==undefined):(!source_id||!target_id))
    throw new CanvasInvalid("Supply both attached node IDs or explicit anchors, not both");
  const source=anchors?flattenCanvasAnchor(anchors.source):{nodeId:source_id!,property:undefined};
  const target=anchors?flattenCanvasAnchor(anchors.target):{nodeId:target_id!,property:undefined};
  const payload = {
    ...structuredClone(template), id, graphUid: boardId, createdAt: new Date().toISOString(),
    source: source.nodeId, target: target.nodeId,
    ...(parent_id!==undefined?{parentId:parent_id}:{}),
    properties:{...template.properties,
      ...(source.property?{startPoint:source.property}:{}),
      ...(target.property?{endPoint:target.property}:{}),
      ...(anchors?.control_point?{edgeControlPoint:{type:"position",position:anchors.control_point}}:{}),
    },
    ...(label !== undefined ? { label: { markdown: label } } : {}),
    style: {
      ...template.style,
      pathStyle: path_style ?? template.style.pathStyle,
      sourceArrowhead: source_arrowhead ?? template.style.sourceArrowhead,
      targetArrowhead: target_arrowhead ?? template.style.targetArrowhead,
    },
  } satisfies CanvasPayload;
  return payload;
}

export async function createCanvasLink(db: Db, boardId: string, actorId: string, input: z.infer<typeof createLinkInput>,
  options:{beforeWriteSubmit?:()=>void}={}) {
  return createCanvasEntity(db, { boardId, actorId, kind: "link", payload: buildCanvasLinkPayload(boardId,input), inferLinkParent: true, ...options });
}
