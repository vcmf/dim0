import type { Db, JsonValue } from "jazz-tools";
import { app } from "@patchboard/jazz-schema";
import folderLimits from "@patchboard/jazz-schema/canvas-folder-limits.json" with { type: "json" };

/** Transport-safe, unmodified Dim0 canvas records (notes, documents and links). */
export type CanvasEntityKind = "node" | "link";
export type CanvasPayload = Record<string, JsonValue>;
export type CanvasEntity = {
  id: string;
  boardId: string;
  kind: CanvasEntityKind;
  payload: CanvasPayload;
  version: number;
  updatedBy: string;
};

export class CanvasPermissionDenied extends Error {
  constructor() { super("Board membership or editor permission required"); this.name = "CanvasPermissionDenied"; }
}

export class CanvasConflict extends Error {
  constructor() { super("Entity already exists or expected version does not match"); this.name = "CanvasConflict"; }
}

export class CanvasInvalid extends Error {
  constructor(message: string) { super(message); this.name = "CanvasInvalid"; }
}

/** Stable, caller-actionable hierarchy denials, identical across adapters. */
export class CanvasHierarchyConflict extends Error {
  constructor(readonly code: "USE_MOVE_CANVAS_ENTITIES" | "FOLDER_NOT_EMPTY" | "FOLDER_TYPE_IMMUTABLE" | "ENTITY_HAS_LINKS") {
    super(code); this.name = "CanvasHierarchyConflict";
  }
}

/** Dim0 emits 32-character UUIDs; Jazz requires canonical 36-character keys. */
export const canvasEntityIdPattern =
  /^(?:[a-f0-9]{32}|[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12})$/i;

/** Map an original Dim0 entity ID to the deterministic Jazz row ID. */
export function jazzCanvasStorageId(id: string): string {
  if (!canvasEntityIdPattern.test(id)) throw new CanvasInvalid("Canvas entity must have a UUID");
  const hex = id.replace(/-/g, "").toLowerCase();
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/** Reject mismatched graph IDs and malformed payloads before touching Jazz. */
export function validateCanvasPayload(
  boardId: string, kind: CanvasEntityKind, payload: unknown,
): asserts payload is CanvasPayload {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new CanvasInvalid("Canvas payload must be a JSON object");
  }
  const obj = payload as Record<string, unknown>;
  if (typeof obj.id !== "string" || !canvasEntityIdPattern.test(obj.id)) {
    throw new CanvasInvalid("Canvas entity must have a UUID");
  }
  if (obj.graphUid !== boardId) {
    throw new CanvasInvalid("Cannot write an entity to another board");
  }
  if ((kind === "link" && obj.type !== "link") ||
      (kind === "node" && obj.type !== "note" && obj.type !== "document")) {
    throw new CanvasInvalid("Canvas entity kind/type mismatch");
  }
  if (kind === "link" && (typeof obj.source !== "string" || typeof obj.target !== "string")) {
    throw new CanvasInvalid("Link must have source and target IDs");
  }
  const serialized = JSON.stringify(obj);
  if (!serialized || serialized.length > 128_000 ||
      JSON.parse(serialized) === null) {
    throw new CanvasInvalid("Canvas payload must be JSON smaller than 128 kB");
  }
}

/** Performs the permission check within the same Jazz transaction as a mutation. */
export async function checkAccess(
  reader: Pick<Db, "one">, boardId: string, actorId: string, write: boolean,
) {
  const board = await reader.one(app.boards.where({ id: boardId }));
  if (!board) throw new CanvasPermissionDenied();
  if (board.ownerId === actorId) return;
  const member = await reader.one(app.boardMembers.where({ boardId, userId: actorId }));
  if (!member || (write && member.role !== "editor" && member.role !== "admin")) {
    throw new CanvasPermissionDenied();
  }
}

/** Expose the original Dim0 entity ID, never the canonical Jazz storage key. */
export function projectCanvasEntity(row: {
  id: string; boardId: string; kind: CanvasEntityKind; payload: unknown;
  version: number; updatedBy: string;
}): CanvasEntity {
  const payload = row.payload as CanvasPayload;
  const originalId = payload?.id;
  if (typeof originalId !== "string" || jazzCanvasStorageId(originalId) !== row.id.toLowerCase()) {
    throw new CanvasInvalid("Stored Jazz entity ID mismatch");
  }
  return { id: originalId, boardId: row.boardId, kind: row.kind, payload, version: row.version, updatedBy: row.updatedBy };
}

/** Derive a Dim0 edit role from Jazz membership, never from a client claim. */
export async function canvasBoardRole(
  db: Db, boardId: string, actorId: string,
): Promise<"owner" | "member" | "viewer"> {
  const board = await db.one(app.boards.where({ id: boardId }));
  if (!board) throw new CanvasPermissionDenied();
  if (board.ownerId === actorId) return "owner";
  const member = await db.one(app.boardMembers.where({ boardId, userId: actorId }));
  if (!member) throw new CanvasPermissionDenied();
  return member.role === "editor" || member.role === "admin" ? "member" : "viewer";
}

/** Single-board discovery, bound to either verified session or approved OAuth grant. */
export async function describeCanvasBoard(db:Db,boardId:string,actorId:string){
  await checkAccess(db,boardId,actorId,false);
  const board=await db.one(app.boards.where({id:boardId}));
  if(!board)throw new CanvasPermissionDenied();
  return {board_id:board.id,title:board.title};
}

/** Read the complete canonical snapshot; canvas hydration must never truncate the board. */
export async function listCanvasEntities(
  db: Db, boardId: string, actorId: string,
): Promise<CanvasEntity[]> {
  await checkAccess(db, boardId, actorId, false);
  const rows = await db.all(app.canvasEntities.where({ boardId }));
  return rows.map(projectCanvasEntity);
}

/** Bounded, deterministic entity pages for external and native assistant callers.
 * Concurrent writes may shift offsets; the canvas uses the complete snapshot instead.
 */
export async function listCanvasEntityPage(db: Db, boardId: string, actorId: string,
  offset = 0, limit = 100) {
  await checkAccess(db, boardId, actorId, false);
  if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1 || limit > 500)
    throw new CanvasInvalid("Invalid canvas page");
  const rows = await db.all(app.canvasEntities.where({ boardId }).orderBy("id", "asc").offset(offset).limit(limit+1));
  return { board_id: boardId, entities: rows.slice(0,limit).map(projectCanvasEntity),
    next_offset: rows.length > limit ? offset+limit : null };
}

/** Read one entity without exposing another board's IDs. */
export async function getCanvasEntity(
  db: Db, boardId: string, actorId: string, id: string,
): Promise<CanvasEntity | null> {
  await checkAccess(db, boardId, actorId, false);
  const row = await db.one(app.canvasEntities.where({ id: jazzCanvasStorageId(id) }));
  return row?.boardId === boardId ? projectCanvasEntity(row) : null;
}

/** Folder type and ancestry use the canonical canvas payload, not a second tree. */
export function isCanvasFolder(kind: CanvasEntityKind, payload: CanvasPayload): boolean {
  const style = payload.style;
  return kind === "node" && payload.type === "note" && !!style &&
    typeof style === "object" && !Array.isArray(style) && style.type === "folder";
}

/** Resolve a root-to-folder path under a caller's already-checked board access. */
export async function resolveCanvasFolderPath(reader: Pick<Db, "one">, boardId: string, target: string | null) {
  const path: CanvasEntity[] = [];
  const seen = new Set<string>();
  let id = target;
  while (id !== null) {
    const key = jazzCanvasStorageId(id);
    if (seen.has(key) || path.length >= folderLimits.maxDepth)
      throw new CanvasInvalid("Invalid folder depth or cycle");
    seen.add(key);
    const row = await reader.one(app.canvasEntities.where({ id: key }));
    if (!row || row.boardId !== boardId) throw new CanvasPermissionDenied();
    const folder = projectCanvasEntity(row);
    if (!isCanvasFolder(folder.kind, folder.payload)) throw new CanvasInvalid("Parent must be a folder");
    path.unshift(folder);
    const parent = folder.payload.parentId;
    if (parent != null && typeof parent !== "string") throw new CanvasInvalid("Invalid folder parent");
    id = parent ?? null;
  }
  return path;
}

/** Validate new parent and folder count inside the same insert transaction. */
export async function validateCanvasCreatePlacement(reader: Pick<Db, "one" | "all">, boardId: string,
  kind: CanvasEntityKind, payload: CanvasPayload) {
  const parent = payload.parentId;
  if (parent != null && typeof parent !== "string") throw new CanvasInvalid("Invalid folder parent");
  const path = await resolveCanvasFolderPath(reader, boardId, parent ?? null);
  const parentId = path.at(-1)?.id ?? null;
  if (parentId) payload.parentId = parentId;
  if (!isCanvasFolder(kind, payload)) return;
  if (path.length >= folderLimits.maxDepth) throw new CanvasInvalid("Maximum folder depth reached");
  const rows = await reader.all(app.canvasEntities.where({ boardId, kind: "node" }));
  const count = rows.filter(row => {
    const entity = projectCanvasEntity(row);
    const parent = entity.payload.parentId;
    return isCanvasFolder(entity.kind, entity.payload) &&
      (parentId === null ? parent == null : typeof parent === "string" &&
        canvasEntityIdPattern.test(parent) && jazzCanvasStorageId(parent) === jazzCanvasStorageId(parentId));
  }).length;
  if (count >= folderLimits.maxFoldersPerLayer) throw new CanvasInvalid("Maximum folders per layer reached");
}

/** Resolve attached endpoints in the same transaction as link creation/update.
 * Legacy free endpoints retain their empty-string sentinel. Typed links require both.
 */
async function validateCanvasLinkEndpoints(reader: Pick<Db, "one">, boardId: string,
  payload: CanvasPayload, inferParent: boolean) {
  const endpoints: CanvasEntity[] = [];
  for (const field of ["source", "target"] as const) {
    const id = payload[field];
    if (id === "") {
      if(inferParent){
        const props=payload.properties;
        const key=field==="source"?"startPoint":"endPoint";
        const point=props&&typeof props==="object"&&!Array.isArray(props)?props[key]:null;
        const value=point&&typeof point==="object"&&!Array.isArray(point)?point.position:null;
        if(!point||typeof point!=="object"||Array.isArray(point)||point.isLocalOffset!==false||
          !value||typeof value!=="object"||Array.isArray(value)||typeof value.x!=="number"||
          typeof value.y!=="number"||!Number.isFinite(value.x)||!Number.isFinite(value.y))
          throw new CanvasInvalid("Free connector end requires a world point");
      }
      continue;
    }
    if (typeof id !== "string" || !canvasEntityIdPattern.test(id)) throw new CanvasInvalid("Invalid link endpoint");
    const row = await reader.one(app.canvasEntities.where({ id: jazzCanvasStorageId(id) }));
    if (!row || row.boardId !== boardId) throw new CanvasPermissionDenied();
    if (row.kind !== "node") throw new CanvasInvalid("Link endpoint must be a node");
    const node = projectCanvasEntity(row);
    payload[field] = node.id;
    endpoints.push(node);
  }
  if (inferParent && endpoints.length) {
    const parent = endpoints[0]!.payload.parentId ?? null;
    if (endpoints.some(node=>(node.payload.parentId??null)!==parent))
      throw new CanvasInvalid("Link endpoints must be in the same folder");
    if(Object.hasOwn(payload,"parentId")){
      const explicit=payload.parentId??null;
      if(explicit!==parent&&(typeof explicit!=="string"||typeof parent!=="string"||
        jazzCanvasStorageId(explicit)!==jazzCanvasStorageId(parent)))
        throw new CanvasInvalid("Link parent must match attached endpoint folder");
    }
    if (parent === null) delete payload.parentId;
    else payload.parentId = parent;
  }
  for (const node of endpoints)
    if ((node.payload.parentId ?? null) !== (payload.parentId ?? null))
      throw new CanvasInvalid("Link and endpoints must be in the same folder");
}

/** Atomically create a complete node/link with its original Dim0 ID. */
export async function createCanvasEntity(
  db: Db,
  input: { boardId: string; actorId: string; kind: CanvasEntityKind; payload: CanvasPayload; inferLinkParent?: boolean; beforeWriteSubmit?:()=>void },
): Promise<CanvasEntity> {
  validateCanvasPayload(input.boardId, input.kind, input.payload);
  const payload = { ...input.payload };
  const storageId = jazzCanvasStorageId(payload.id as string);
  input.beforeWriteSubmit?.();
  const result = await db.serializableTransaction(async (tx) => {
    await checkAccess(tx, input.boardId, input.actorId, true);
    input.beforeWriteSubmit?.();
    if (await tx.one(app.canvasEntities.where({ id: storageId }))) throw new CanvasConflict();
    if (input.kind === "link") await validateCanvasLinkEndpoints(tx, input.boardId, payload, input.inferLinkParent === true);
    if (payload.parentId != null || isCanvasFolder(input.kind, payload))
      await validateCanvasCreatePlacement(tx, input.boardId, input.kind, payload);
    input.beforeWriteSubmit?.();
    tx.insert(app.canvasEntities, {
      boardId: input.boardId, kind: input.kind, payload,
      version: 1, updatedBy: input.actorId,
    }, { id: storageId });
    return { id: payload.id as string, boardId: input.boardId, kind: input.kind,
      payload, version: 1, updatedBy: input.actorId };
  });
  await result.wait({ timeoutMs: 10_000 });
  return result.value;
}

/** Compare-and-swap update, preserving immutable identity, scope and entity kind. */
export async function updateCanvasEntity(
  db: Db,
  input: { boardId: string; actorId: string; id: string; expectedVersion: number; payload: CanvasPayload },
): Promise<CanvasEntity> {
  const result = await db.serializableTransaction(async (tx) => {
    await checkAccess(tx, input.boardId, input.actorId, true);
    const entity = await tx.one(app.canvasEntities.where({ id: jazzCanvasStorageId(input.id) }));
    if (!entity || entity.boardId !== input.boardId) throw new CanvasPermissionDenied();
    if (entity.version !== input.expectedVersion) throw new CanvasConflict();
    validateCanvasPayload(input.boardId, entity.kind, input.payload);
    if (input.payload.id !== input.id) throw new CanvasInvalid("Cannot change entity ID");
    const previous = projectCanvasEntity(entity).payload;
    if ((previous.type === "document") !== (input.payload.type === "document"))
      throw new CanvasInvalid("Document identity is immutable");
    // The generic replacement contract cannot bypass the atomic, receipt-backed
    // move command. Require a separate move even when the caller edits content.
    if ((previous.parentId ?? null) !== (input.payload.parentId ?? null))
      throw new CanvasHierarchyConflict("USE_MOVE_CANVAS_ENTITIES");
    if (isCanvasFolder(entity.kind, previous) !== isCanvasFolder(entity.kind, input.payload))
      throw new CanvasHierarchyConflict("FOLDER_TYPE_IMMUTABLE");
    const payload = { ...input.payload };
    if (entity.kind === "link") await validateCanvasLinkEndpoints(tx, input.boardId, payload, false);
    const version = entity.version + 1;
    tx.update(app.canvasEntities, jazzCanvasStorageId(input.id), {
      payload, version, updatedBy: input.actorId,
    });
    return { id: input.id, boardId: input.boardId, kind: entity.kind,
      payload, version, updatedBy: input.actorId };
  });
  await result.wait({ timeoutMs: 10_000 });
  return result.value;
}

/** Remove only an existing in-scope node/link under the current write grant. */
export async function deleteCanvasEntity(
  db: Db,
  input: { boardId: string; actorId: string; id: string; expectedVersion: number },
): Promise<{ id: string; deleted: true }> {
  const result = await db.serializableTransaction(async (tx) => {
    await checkAccess(tx, input.boardId, input.actorId, true);
    const entity = await tx.one(app.canvasEntities.where({ id: jazzCanvasStorageId(input.id) }));
    if (!entity || entity.boardId !== input.boardId) throw new CanvasPermissionDenied();
    if (entity.version !== input.expectedVersion) throw new CanvasConflict();
    if (isCanvasFolder(entity.kind, projectCanvasEntity(entity).payload)) {
      const rows = await tx.all(app.canvasEntities.where({ boardId: input.boardId }));
      const key = jazzCanvasStorageId(input.id);
      if (rows.some(row => {
        const parent = projectCanvasEntity(row).payload.parentId;
        return typeof parent === "string" && canvasEntityIdPattern.test(parent) &&
          jazzCanvasStorageId(parent) === key;
      })) throw new CanvasHierarchyConflict("FOLDER_NOT_EMPTY");
    }
    if (entity.kind === "node") {
      const links = await tx.all(app.canvasEntities.where({ boardId: input.boardId, kind: "link" }));
      const key = jazzCanvasStorageId(input.id);
      if (links.some(row => {
        const payload = projectCanvasEntity(row).payload;
        return [payload.source, payload.target].some(end =>
          typeof end === "string" && canvasEntityIdPattern.test(end) && jazzCanvasStorageId(end) === key);
      })) throw new CanvasHierarchyConflict("ENTITY_HAS_LINKS");
    }
    tx.delete(app.canvasEntities, jazzCanvasStorageId(input.id));
    const document = await tx.one(app.canvasDocumentTexts.where({ id: jazzCanvasStorageId(input.id) }));
    if (document && document.boardId === input.boardId) tx.delete(app.canvasDocumentTexts, document.id);
    // A deleted applet must not leak runtime state into a later node with the
    // same ID. This cleanup is atomic with its authoritative Canvas deletion.
    const state = await tx.one(app.appletStates.where({ id: jazzCanvasStorageId(input.id) }));
    if (state && state.boardId === input.boardId) tx.delete(app.appletStates, state.id);
    return { id: input.id, deleted: true as const };
  });
  await result.wait({ timeoutMs: 10_000 });
  return result.value;
}
