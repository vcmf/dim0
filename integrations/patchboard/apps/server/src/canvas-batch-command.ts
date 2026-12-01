import { createHash } from "node:crypto";
import { z } from "zod";
import { PersistedWriteRejectedError, WriteWaitTimeoutError, type Db, type JsonValue } from "jazz-tools";
import { app } from "@patchboard/jazz-schema";
import { canvasEntityIdPattern, jazzCanvasStorageId, checkAccess, projectCanvasEntity,
  validateCanvasPayload, CanvasPermissionDenied, CanvasConflict, CanvasInvalid,
  type CanvasEntity, type CanvasPayload } from "./canvas-entity-service.ts";
import { uuidFromHash, CanvasPatchRequestConflict, CanvasPatchCommitUnknown } from "./canvas-versioned-patch.ts";

export const batchTarget = z.object({
  entity_id: z.string().regex(canvasEntityIdPattern),
  expected_version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1),
}).strict();
export const batchRequestId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/);
type Target = z.infer<typeof batchTarget>;
export const canonicalBatchTargets = (targets: Target[]) => targets.map(t => ({
  ...t, entity_id: jazzCanvasStorageId(t.entity_id),
})).sort((a,b) => a.entity_id.localeCompare(b.entity_id));

export function canvasBatchIdentity<T extends "group_canvas_entities" | "arrange_notes" | "write_document" | "format_canvas_entity">(
  tool: T, boardId: string, actorId: string, requestId: string, command: unknown,
) {
  return {tool, boardId, actorId, requestId,
    receiptId: uuidFromHash("dim0:canvas-batch:receipt:v1", boardId, actorId, requestId),
    fingerprint: createHash("sha256").update(JSON.stringify({tool,command})).digest("hex"),
  };
}
type Identity = ReturnType<typeof canvasBatchIdentity>;

export const batchEntityMetadata = z.object({
  id: z.string().regex(canvasEntityIdPattern), version: z.number().int().positive(), updatedBy: z.string().uuid(),
});

/** Commit a bounded selection mutation and a replayable receipt in one Jazz transaction. */
export async function executeCanvasBatch<R extends Record<string, JsonValue>>(
  db: Db, op: Identity, operation: "group" | "arrange" | "format", targets: Target[],
  resultSchema: z.ZodType<R[]>,
  plan: (rows: ReadonlyMap<string, CanvasEntity>, selected: CanvasEntity[]) => Promise<{
    payloads: Map<string, CanvasPayload>; project: (entity: CanvasEntity) => R;
  }> | {payloads: Map<string, CanvasPayload>; project: (entity: CanvasEntity) => R},
  options: { beforeWriteSubmit?: () => void } = {},
) {
  const keys = targets.map(t => t.entity_id);
  if (new Set(keys).size !== targets.length) throw new CanvasInvalid("Duplicate batch target");
  const replay = (prior: {boardId:string;actorId:string;requestId:string;operation:string;fingerprint:string;committedEntities:unknown}) => {
    if (prior.boardId !== op.boardId || prior.actorId !== op.actorId || prior.requestId !== op.requestId ||
        prior.operation !== operation || prior.fingerprint !== op.fingerprint) throw new CanvasPatchRequestConflict();
    const entities = resultSchema.safeParse(prior.committedEntities);
    if (!entities.success) throw new CanvasInvalid("Invalid committed batch receipt");
    return {receiptId:op.receiptId, entities:entities.data, replayed:true};
  };
  options.beforeWriteSubmit?.();
  const result = await db.serializableTransaction(async tx => {
    await checkAccess(tx, op.boardId, op.actorId, true);
    options.beforeWriteSubmit?.();
    const prior = await tx.one(app.canvasBatchReceipts.where({id:op.receiptId}));
    if (prior) return replay(prior);
    const all = await tx.all(app.canvasEntities.where({boardId:op.boardId}).limit(501));
    if (all.length > 500) throw new CanvasInvalid("Canvas exceeds snapshot limit");
    const rows = new Map(all.map(row=>[row.id,projectCanvasEntity(row)]));
    const selected = targets.map(target=>{
      const entity=rows.get(target.entity_id);
      if(!entity)throw new CanvasPermissionDenied();
      if(entity.version!==target.expected_version)throw new CanvasConflict();
      return entity;
    });
    const mutation=await plan(rows,selected);
    options.beforeWriteSubmit?.();
    for(const [key,payload] of mutation.payloads) {
      if(!keys.includes(key))throw new CanvasInvalid("Batch plan targets an unselected entity");
      const entity=rows.get(key)!;
      const version=entity.version+1;
      const next: CanvasPayload={...payload,version};
      validateCanvasPayload(op.boardId,entity.kind,next);
      if(next.id!==entity.id)throw new CanvasInvalid("Cannot change entity ID");
      tx.update(app.canvasEntities,key,{payload:next,version,updatedBy:op.actorId});
      rows.set(key,{...entity,payload:next,version,updatedBy:op.actorId});
    }
    const entities = keys.map(key=>mutation.project(rows.get(key)!));
    tx.insert(app.canvasBatchReceipts,{boardId:op.boardId,actorId:op.actorId,requestId:op.requestId,
      operation,fingerprint:op.fingerprint,committedEntities:entities},{id:op.receiptId});
    return {receiptId:op.receiptId,entities,replayed:false};
  });
  try{await result.wait({timeoutMs:10000});return result.value;}
  catch(error){
    if(error instanceof PersistedWriteRejectedError){
      await checkAccess(db,op.boardId,op.actorId,true);
      const prior=await db.one(app.canvasBatchReceipts.where({id:op.receiptId}),{tier:"remote"});
      if(prior)return replay(prior);
      for(const target of targets){
        const current=await db.one(app.canvasEntities.where({id:target.entity_id}),{tier:"remote"});
        if(current?.boardId===op.boardId && current.version!==target.expected_version)throw new CanvasConflict();
      }
    }
    if(error instanceof WriteWaitTimeoutError)throw new CanvasPatchCommitUnknown(op.requestId,op.receiptId);
    throw error;
  }
}
