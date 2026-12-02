import { assertAppletSource } from "./canvas-applet-source.ts";
import { z } from "zod";
import type { Db } from "jazz-tools";
import templates from "@patchboard/jazz-schema/canvas-note-templates.json" with { type: "json" };
import { canvasEntityIdPattern, createCanvasEntity, checkAccess, CanvasInvalid, type CanvasPayload } from "./canvas-entity-service.ts";

type NoteType = Exclude<keyof typeof templates, "folder" | "applet" | "image" | "ink">;
export const markdownNoteTypes = Object.keys(templates).filter(type => type !== "folder" && type !== "applet" && type !== "image" && type !== "ink") as [NoteType, ...NoteType[]];
const typedNoteTypes = [...markdownNoteTypes,"applet"] as const;
const entityId = z.string().regex(canvasEntityIdPattern);

const placement = {
  id: entityId,
  title: z.string().max(2000),
  x: z.number().finite(),
  y: z.number().finite(),
  parent_id: entityId.nullable().optional(),
};

/** Semantic creation of ordinary Markdown notes. Artifact-specific formats use separate contracts. */
export const writeNoteInput = z.object({
  ...placement,
  markdown: z.string().max(16000),
  note_type: z.enum(typedNoteTypes).default("rectangle"),
}).strict();

export const createFolderInput = z.object(placement).strict();

/** Pure canonical native payload builder, also used by atomic diagram creation. */
export function buildTypedCanvasPayload(boardId: string,
  input: z.infer<typeof createFolderInput> & { markdown?: string; note_type: keyof typeof templates }): CanvasPayload {
  const { id, title, markdown, note_type, x, y, parent_id } = input;
  const template = structuredClone(templates[note_type]);
  const payload = {
    ...template, id, graphUid: boardId, createdAt: new Date().toISOString(),
    roughSeed: Array.from(id).reduce((hash, c) => (hash * 31 + c.charCodeAt(0)) >>> 0, 0),
    label: { markdown: title },
    ...(markdown !== undefined ? { content: { markdown } } : {}),
    properties: { ...template.properties, nodePosition: { type: "position", position: { x, y } },
      ...(note_type === "slide" ? { slideName: { type: "text", text: title } } : {}) },
    ...(parent_id ? { parentId: parent_id } : {}),
  } satisfies CanvasPayload;
  return payload;
}

function createTypedCanvasNode(db: Db, boardId: string, actorId: string,
  input: Parameters<typeof buildTypedCanvasPayload>[1]) {
  return createCanvasEntity(db, { boardId, actorId, kind: "node", payload: buildTypedCanvasPayload(boardId,input) });
}

export async function createTypedCanvasNote(db: Db, boardId: string, actorId: string, input: unknown) {
  const parsed = writeNoteInput.safeParse(input);
  if (!parsed.success) throw new CanvasInvalid("Invalid typed note");
  if(parsed.data.note_type==="applet"){
    await checkAccess(db,boardId,actorId,true);
    assertAppletSource(parsed.data.markdown);
  }
  return createTypedCanvasNode(db, boardId, actorId, parsed.data);
}

export async function createCanvasFolder(db: Db, boardId: string, actorId: string, input: unknown) {
  const parsed = createFolderInput.safeParse(input);
  if (!parsed.success) throw new CanvasInvalid("Invalid folder");
  return createTypedCanvasNode(db, boardId, actorId, { ...parsed.data, note_type: "folder" });
}
