import { createHash } from "node:crypto";
import { z } from "zod";
import { PersistedWriteRejectedError, WriteWaitTimeoutError, type Db } from "jazz-tools";
import { app } from "@patchboard/jazz-schema";
import limits from "@patchboard/jazz-schema/canvas-folder-limits.json" with { type: "json" };
import {
  canvasEntityIdPattern, jazzCanvasStorageId, checkAccess, projectCanvasEntity, isCanvasFolder,
  resolveCanvasFolderPath, validateCanvasPayload, CanvasPermissionDenied, CanvasConflict, CanvasInvalid,
  type CanvasEntity, type CanvasPayload,
} from "./canvas-entity-service.ts";
import { uuidFromHash, CanvasPatchRequestConflict, CanvasPatchCommitUnknown } from "./canvas-versioned-patch.ts";
import { canvasGroupIds } from "./canvas-group.ts";

const entityId = z.string().regex(canvasEntityIdPattern);
export const moveCanvasInput = z.object({
  entities: z.array(z.object({
    entity_id: entityId, expected_version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1),
  }).strict()).min(1).max(100),
  parent_id: entityId.nullable(),
  request_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
}).strict();
type MoveInput = z.infer<typeof moveCanvasInput>;
const receiptProjection = z.array(z.object({
  id: entityId, version: z.number().int().positive(), updatedBy: z.string().uuid(),
  parent_id: entityId.nullable(),
}).strict()).min(1).max(100);

const parentKey = (entity: CanvasEntity): string | null => {
  const parent = entity.payload.parentId;
  if (parent == null) return null;
  if (typeof parent !== "string") throw new CanvasInvalid("Invalid folder parent");
  return jazzCanvasStorageId(parent);
};

function canonical(input: MoveInput) {
  return {
    entities: input.entities.map(entity => ({
      entity_id: jazzCanvasStorageId(entity.entity_id), expected_version: entity.expected_version,
    })).sort((a, b) => a.entity_id.localeCompare(b.entity_id)),
    parent_id: input.parent_id === null ? null : jazzCanvasStorageId(input.parent_id),
  };
}

/** Stable batch identity also correlates an interrupted protected MCP write. */
export function canvasReparentIdentity(boardId: string, actorId: string, input: MoveInput) {
  return {
    tool: "move_canvas_entities" as const, boardId, actorId, requestId: input.request_id,
    receiptId: uuidFromHash("dim0:canvas-batch:receipt:v1", boardId, actorId, input.request_id),
    fingerprint: createHash("sha256").update(JSON.stringify({ operation: "reparent", ...canonical(input) })).digest("hex"),
  };
}
type Identity = ReturnType<typeof canvasReparentIdentity>;

/** Verify the final tree, including descendants of any moved folders. */
function validateTree(rows: ReadonlyMap<string, CanvasEntity>, selected: ReadonlySet<string>) {
  const counts = new Map<string | null, number>();
  for (const [key, entity] of rows) {
    const folder = isCanvasFolder(entity.kind, entity.payload);
    if (!folder && !selected.has(key)) continue;
    const seen = new Set([key]);
    let cursor = parentKey(entity), depth = folder ? 1 : 0;
    while (cursor !== null) {
      if (seen.has(cursor)) throw new CanvasInvalid("Folder cycle");
      seen.add(cursor);
      const parent = rows.get(cursor);
      if (!parent || !isCanvasFolder(parent.kind, parent.payload)) throw new CanvasInvalid("Invalid folder parent");
      if (++depth > limits.maxDepth) throw new CanvasInvalid("Maximum folder depth reached");
      cursor = parentKey(parent);
    }
    if (folder) {
      const parent = parentKey(entity);
      const count = (counts.get(parent) ?? 0) + 1;
      if (count > limits.maxFoldersPerLayer) throw new CanvasInvalid("Maximum folders per layer reached");
      counts.set(parent, count);
    }
  }
}

/** All affected links must remain with both endpoints; explicitly include moved links and versions. */
function validateLinks(rows: ReadonlyMap<string, CanvasEntity>, selected: ReadonlySet<string>) {
  for (const [key, link] of rows) {
    if (link.kind !== "link") continue;
    const source = link.payload.source, target = link.payload.target;
    const sourceKey = typeof source === "string" && canvasEntityIdPattern.test(source) ? jazzCanvasStorageId(source) : null;
    const targetKey = typeof target === "string" && canvasEntityIdPattern.test(target) ? jazzCanvasStorageId(target) : null;
    if (!selected.has(key) && !(sourceKey && selected.has(sourceKey)) && !(targetKey && selected.has(targetKey))) continue;
    for(const [id,key] of [[source,sourceKey],[target,targetKey]] as const){
      if(id==="")continue; // Native free endpoints are coordinates, not node references.
      const endpoint=key&&rows.get(key);
      if(!endpoint||endpoint.kind!=="node"||parentKey(endpoint)!==parentKey(link))
        throw new CanvasInvalid("Move connected endpoints and their links together, or remove the connections first");
    }
  }
}

function replayReceipt(prior: {boardId:string;actorId:string;requestId:string;operation:string;fingerprint:string;committedEntities:unknown}, op: Identity) {
  if (prior.boardId !== op.boardId || prior.actorId !== op.actorId || prior.requestId !== op.requestId ||
      prior.operation !== "reparent" || prior.fingerprint !== op.fingerprint) throw new CanvasPatchRequestConflict();
  const result = receiptProjection.safeParse(prior.committedEntities);
  if (!result.success) throw new CanvasInvalid("Invalid committed batch receipt");
  return { receiptId: op.receiptId, entities: result.data, replayed: true };
}

/** Atomic versioned reparent. Descendant IDs, content, geometry and applet state are not rewritten. */
export async function moveCanvasEntities(db: Db, boardId: string, actorId: string, input: MoveInput,
  options: { beforeWriteSubmit?: () => void } = {}) {
  const op = canvasReparentIdentity(boardId, actorId, input);
  const command = canonical(input);
  const selected = new Set(command.entities.map(entity => entity.entity_id));
  if (selected.size !== command.entities.length) throw new CanvasInvalid("Duplicate entity ID in move");
  options.beforeWriteSubmit?.();
  const result = await db.serializableTransaction(async tx => {
    await checkAccess(tx, boardId, actorId, true);
    options.beforeWriteSubmit?.();
    const prior = await tx.one(app.canvasBatchReceipts.where({ id: op.receiptId }));
    if (prior) return replayReceipt(prior, op);

    const path = await resolveCanvasFolderPath(tx, boardId, command.parent_id);
    const parentId = path.at(-1)?.id ?? null;
    const all = await tx.all(app.canvasEntities.where({ boardId }).limit(501));
    if (all.length > 500) throw new CanvasInvalid("Canvas exceeds snapshot limit");
    const rows = new Map(all.map(row => [row.id, projectCanvasEntity(row)]));
    for (const { entity_id, expected_version } of command.entities) {
      const entity = rows.get(entity_id);
      if (!entity) throw new CanvasPermissionDenied();
      if (entity.version !== expected_version) throw new CanvasConflict();
      // A folder move includes its descendants implicitly. Do not silently flatten them.
      let cursor = parentKey(entity);
      const visited = new Set<string>();
      while (cursor !== null) {
        if (selected.has(cursor) || visited.has(cursor))
          throw new CanvasInvalid("Select folder roots, not their descendants");
        visited.add(cursor);
        const parent = rows.get(cursor);
        if (!parent) throw new CanvasInvalid("Invalid folder parent");
        cursor = parentKey(parent);
      }
    }
    const changed = new Map<string, CanvasEntity>();
    for (const { entity_id } of command.entities) {
      const entity = rows.get(entity_id)!;
      if (parentKey(entity) === command.parent_id) continue;
      const version = entity.version + 1;
      const payload: CanvasPayload = { ...entity.payload, version };
      if (parentId) payload.parentId = parentId;
      else delete payload.parentId;
      validateCanvasPayload(boardId, entity.kind, payload);
      const moved = { ...entity, payload, version, updatedBy: actorId };
      rows.set(entity_id, moved);
      changed.set(entity_id, moved);
    }
    validateTree(rows, selected);
    validateLinks(rows, selected);
    // Membership is layer-local. Move every member of an affected group
    // together, or explicitly ungroup before moving part of it.
    const groups = new Map<string, string | null>();
    for (const entity of changed.values())
      for (const group of canvasGroupIds(entity)) groups.set(group, parentKey(entity));
    for (const entity of rows.values())
      for (const group of canvasGroupIds(entity))
        if (groups.has(group) && groups.get(group) !== parentKey(entity))
          throw new CanvasInvalid("Move all group members together or ungroup first");
    options.beforeWriteSubmit?.();
    for (const [key, entity] of changed)
      tx.update(app.canvasEntities, key, { payload: entity.payload, version: entity.version, updatedBy: actorId });
    const entities = command.entities.map(({ entity_id }) => {
      const entity = rows.get(entity_id)!;
      return { id: entity.id, version: entity.version, updatedBy: entity.updatedBy,
        parent_id: typeof entity.payload.parentId === "string" ? entity.payload.parentId : null };
    });
    tx.insert(app.canvasBatchReceipts, {
      boardId, actorId, requestId: op.requestId, operation: "reparent",
      fingerprint: op.fingerprint, committedEntities: entities,
    }, { id: op.receiptId });
    return { receiptId: op.receiptId, entities, replayed: false };
  });
  try {
    await result.wait({ timeoutMs: 10_000 });
    return result.value;
  } catch (error) {
    if (error instanceof PersistedWriteRejectedError) {
      await checkAccess(db, boardId, actorId, true);
      const prior = await db.one(app.canvasBatchReceipts.where({ id: op.receiptId }), { tier: "remote" });
      if (prior) return replayReceipt(prior, op);
      for (const entity of command.entities) {
        const current = await db.one(app.canvasEntities.where({ id: entity.entity_id }), { tier: "remote" });
        if (current?.boardId === boardId && current.version !== entity.expected_version) throw new CanvasConflict();
      }
    }
    if (error instanceof WriteWaitTimeoutError) throw new CanvasPatchCommitUnknown(op.requestId, op.receiptId);
    throw error;
  }
}
