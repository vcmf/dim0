import { z } from "zod";
import { PersistedWriteRejectedError, WriteWaitTimeoutError, type Db } from "jazz-tools";
import { app } from "@patchboard/jazz-schema";
import { batchEntityMetadata, batchRequestId, canvasBatchIdentity } from "./canvas-batch-command.ts";
import { CanvasConflict, CanvasInvalid, checkAccess, canvasEntityIdPattern, jazzCanvasStorageId, projectCanvasEntity,
  resolveCanvasFolderPath, validateCanvasPayload, type CanvasEntity } from "./canvas-entity-service.ts";
import { CanvasPatchCommitUnknown, CanvasPatchRequestConflict } from "./canvas-versioned-patch.ts";
import { buildTypedCanvasPayload } from "./canvas-note-create.ts";
import { buildCanvasLinkPayload } from "./canvas-link-create.ts";
import { planLayout } from "./canvas-layout.ts";

const id=z.string().uuid();
export const createAnswerDiagramInput=z.object({
  request_id:batchRequestId, kind:z.enum(["Mapify","Schemify"]),
  parent_id:z.string().regex(canvasEntityIdPattern).nullable(),
  nodes:z.array(z.object({id,title:z.string().min(1).max(200),markdown:z.string().max(1000)}).strict()).min(2).max(12),
  links:z.array(z.object({id,source_id:id,target_id:id,label:z.string().max(200)}).strict()).min(1).max(30),
}).strict();
export type AnswerDiagramInput=z.infer<typeof createAnswerDiagramInput>;
type Input=AnswerDiagramInput;
const receiptSchema=z.array(batchEntityMetadata.extend({kind:z.enum(["node","link"])}).strict()).min(3).max(42);

/** Validate actual new entity IDs and topology, independently of the untrusted model/browser. */
function validatePlan(input:Input){
  const nodeIds=new Set(input.nodes.map(n=>jazzCanvasStorageId(n.id)));
  const allIds=new Set([...input.nodes,...input.links].map(n=>jazzCanvasStorageId(n.id)));
  if(allIds.size!==input.nodes.length+input.links.length)throw new CanvasInvalid("Duplicate diagram entity ID");
  const incoming=new Map<string,number>(),adj=new Map<string,Set<string>>(),edges=new Set<string>();
  for(const link of input.links){
    const source=jazzCanvasStorageId(link.source_id),target=jazzCanvasStorageId(link.target_id);
    // Require exact original ID spelling so links and their nodes are identical in the projection.
    if(!input.nodes.some(n=>n.id===link.source_id)||!input.nodes.some(n=>n.id===link.target_id)||
      source===target||edges.has(source+":"+target))throw new CanvasInvalid("Invalid diagram link");
    edges.add(source+":"+target);
    incoming.set(target,(incoming.get(target)??0)+1);
    if(!adj.has(source))adj.set(source,new Set());
    if(!adj.has(target))adj.set(target,new Set());
    adj.get(source)!.add(target);adj.get(target)!.add(source);
  }
  const seen=new Set<string>(),queue=[...nodeIds].slice(0,1);
  while(queue.length){const next=queue.pop()!;if(seen.has(next))continue;seen.add(next);for(const n of adj.get(next)??[])queue.push(n);}
  if(seen.size!==nodeIds.size)throw new CanvasInvalid("Diagram is disconnected");
  if(input.kind==="Mapify"&&(edges.size!==nodeIds.size-1||[...nodeIds].filter(n=>!incoming.has(n)).length!==1||
    [...incoming.values()].some(n=>n!==1)))throw new CanvasInvalid("Mind map must be a rooted tree");
}

export function canvasAnswerDiagramIdentity(boardId:string,actorId:string,input:Input){
  // Keep the existing identity and fingerprint format identical across adapters.
  return canvasBatchIdentity("create_answer_diagram",boardId,actorId,input.request_id,{
    kind:input.kind,parent_id:input.parent_id,nodes:input.nodes,links:input.links,
  });
}
type Identity=ReturnType<typeof canvasAnswerDiagramIdentity>;
type StoredReceipt={boardId:string;actorId:string;requestId:string;operation:string;fingerprint:string;committedEntities:unknown};
export class CanvasDiagramCanceled extends Error {
  constructor(){super("DIAGRAM_REQUEST_CANCELED");}
}
function receiptOutcome(op:Identity,prior:StoredReceipt){
  if(prior.boardId!==op.boardId||prior.actorId!==op.actorId||prior.requestId!==op.requestId||
    prior.fingerprint!==op.fingerprint)throw new CanvasPatchRequestConflict();
  if(prior.operation==="answer_diagram_canceled"){
    if(!Array.isArray(prior.committedEntities)||prior.committedEntities.length!==0)throw new CanvasInvalid("Invalid canceled diagram receipt");
    return {status:"canceled" as const,receiptId:op.receiptId,requestId:op.requestId};
  }
  if(prior.operation!=="answer_diagram")throw new CanvasPatchRequestConflict();
  return {status:"committed" as const,receipt:{receiptId:op.receiptId,entities:receiptSchema.parse(prior.committedEntities),replayed:true}};
}
function replayDiagram(op:Identity,prior:StoredReceipt){
  const result=receiptOutcome(op,prior);
  if(result.status==="canceled")throw new CanvasDiagramCanceled();
  return result.receipt;
}

/** Resolve without ever creating canvas entities. If the original target is
 * absent, atomically fence the exact request with a terminal receipt in the
 * SAME receipt namespace as creation. A bare missing receipt is not proof of
 * noncommit: an old in-flight request may still win the serializable commit.
 * Only an acknowledged fence allows a different request/target.
 */
export async function resolveAnswerDiagram(db:Db,boardId:string,actorId:string,raw:unknown){
  const input=createAnswerDiagramInput.parse(raw);
  validatePlan(input);
  const op=canvasAnswerDiagramIdentity(boardId,actorId,input);
  const transaction=await db.serializableTransaction(async tx=>{
    await checkAccess(tx,boardId,actorId,true);
    const prior=await tx.one(app.canvasBatchReceipts.where({id:op.receiptId}));
    if(prior)return receiptOutcome(op,prior);
    if(input.parent_id!==null){
      const target=await tx.one(app.canvasEntities.where({id:jazzCanvasStorageId(input.parent_id)}));
      if(!target){
        tx.insert(app.canvasBatchReceipts,{boardId,actorId,requestId:op.requestId,
          operation:"answer_diagram_canceled",fingerprint:op.fingerprint,committedEntities:[]},{id:op.receiptId});
        return {status:"canceled" as const,receiptId:op.receiptId,requestId:op.requestId};
      }
    }
    // Existing, foreign or malformed target: validate it under the same board
    // boundary; never treat denial or invalid ancestry as evidence of deletion.
    await resolveCanvasFolderPath(tx,boardId,input.parent_id);
    return {status:"pending_original_folder" as const};
  });
  try{
    await transaction.wait({timeoutMs:10000});
    if(transaction.value.status==="pending_original_folder")return transaction.value;
    // Require authoritative receipt visibility, not an optimistic local read.
    await checkAccess(db,boardId,actorId,true);
    const prior=await db.one(app.canvasBatchReceipts.where({id:op.receiptId}),{tier:"remote"});
    if(!prior)throw new CanvasPatchCommitUnknown(op.requestId,op.receiptId);
    return receiptOutcome(op,prior);
  }
  catch(error){
    if(error instanceof PersistedWriteRejectedError){
      await checkAccess(db,boardId,actorId,true);
      const prior=await db.one(app.canvasBatchReceipts.where({id:op.receiptId}),{tier:"remote"});
      if(prior)return receiptOutcome(op,prior);
    }
    if(error instanceof WriteWaitTimeoutError||error instanceof PersistedWriteRejectedError)
      throw new CanvasPatchCommitUnknown(op.requestId,op.receiptId);
    throw error;
  }
}

/** One bounded, receipt-backed command. No intermediate graph can be published.
 * The test-only hook models a failure after node inserts and before the first link.
 */
export async function createAnswerDiagram(db:Db,boardId:string,actorId:string,raw:unknown,
  options:{beforeFirstLink?:()=>void|Promise<void>;beforeWriteSubmit?:()=>void}={}){
  const input=createAnswerDiagramInput.parse(raw);
  validatePlan(input);
  const op=canvasAnswerDiagramIdentity(boardId,actorId,input);
  options.beforeWriteSubmit?.();
  const transaction=await db.serializableTransaction(async tx=>{
    await checkAccess(tx,boardId,actorId,true);
    options.beforeWriteSubmit?.();
    const prior=await tx.one(app.canvasBatchReceipts.where({id:op.receiptId}));
    if(prior)return receiptOutcome(op,prior);
    const path=await resolveCanvasFolderPath(tx,boardId,input.parent_id);
    const parent=path.at(-1)?.id??null;
    const rows=new Map((await tx.all(app.canvasEntities.where({boardId}))).map(row=>[row.id,projectCanvasEntity(row)]));
    for(const entity of [...input.nodes,...input.links]){
      if(await tx.one(app.canvasEntities.where({id:jazzCanvasStorageId(entity.id)})))throw new CanvasConflict();
    }
    const make=(kind:CanvasEntity["kind"],payload:CanvasEntity["payload"]):CanvasEntity=>{
      validateCanvasPayload(boardId,kind,payload);
      return {id:String(payload.id),boardId,kind,payload,version:1,updatedBy:actorId};
    };
    const nodes=input.nodes.map(n=>make("node",buildTypedCanvasPayload(boardId,{...n,note_type:"rectangle",x:0,y:0,parent_id:parent})));
    const links=input.links.map(l=>make("link",buildCanvasLinkPayload(boardId,{...l,parent_id:parent??undefined})));
    for(const entity of [...nodes,...links])rows.set(jazzCanvasStorageId(entity.id),entity);
    const layout=await planLayout(rows,nodes,input.kind==="Mapify"?"LR":"TB","below_content");
    const finalNodes=nodes.map(n=>({...n,payload:layout.payloads.get(jazzCanvasStorageId(n.id))??n.payload}));
    const insert=(entity:CanvasEntity)=>{
      validateCanvasPayload(boardId,entity.kind,entity.payload);
      tx.insert(app.canvasEntities,{boardId,kind:entity.kind,payload:entity.payload,version:1,updatedBy:actorId},{id:jazzCanvasStorageId(entity.id)});
    };
    options.beforeWriteSubmit?.();
    for(const node of finalNodes)insert(node);
    if(options.beforeFirstLink)await options.beforeFirstLink();
    for(const link of links)insert(link);
    const entities=receiptSchema.parse([...finalNodes,...links].map(({id,kind,version,updatedBy})=>({id,kind,version,updatedBy})));
    options.beforeWriteSubmit?.();
    tx.insert(app.canvasBatchReceipts,{boardId,actorId,requestId:input.request_id,operation:"answer_diagram",
      fingerprint:op.fingerprint,committedEntities:entities},{id:op.receiptId});
    return {status:"committed" as const,receipt:{receiptId:op.receiptId,entities,replayed:false}};
  });
  try{
    await transaction.wait({timeoutMs:10000});
    const result=transaction.value;
    if(result.status==="committed"&&!result.receipt.replayed)return result.receipt;
    // A replay/cancellation is conclusive only when the exact terminal receipt
    // is visible at the authoritative tier. This also protects MCP lease drain.
    await checkAccess(db,boardId,actorId,true);
    const prior=await db.one(app.canvasBatchReceipts.where({id:op.receiptId}),{tier:"remote"});
    if(!prior)throw new CanvasPatchCommitUnknown(op.requestId,op.receiptId);
    return replayDiagram(op,prior);
  }
  catch(error){
    if(error instanceof PersistedWriteRejectedError){
      await checkAccess(db,boardId,actorId,true);
      const prior=await db.one(app.canvasBatchReceipts.where({id:op.receiptId}),{tier:"remote"});
      if(prior)return replayDiagram(op,prior);
    }
    if(error instanceof WriteWaitTimeoutError)throw new CanvasPatchCommitUnknown(input.request_id,op.receiptId);
    throw error;
  }
}
