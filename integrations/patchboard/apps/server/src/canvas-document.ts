import {z} from "zod";
import {PersistedWriteRejectedError,WriteWaitTimeoutError,type Db,type JsonValue} from "jazz-tools";
import {app} from "@patchboard/jazz-schema";
import templates from "@patchboard/jazz-schema/canvas-note-templates.json" with {type:"json"};
import {chunkMarkdown,DocChunkIndex} from "./generated/document-search.mjs";
import {checkAccess,projectCanvasEntity,validateCanvasPayload,validateCanvasCreatePlacement,
  CanvasInvalid,CanvasPermissionDenied,CanvasConflict,canvasEntityIdPattern,jazzCanvasStorageId,type CanvasPayload} from "./canvas-entity-service.ts";
import {batchRequestId,canvasBatchIdentity,batchEntityMetadata} from "./canvas-batch-command.ts";
import {CanvasPatchRequestConflict,CanvasPatchCommitUnknown} from "./canvas-versioned-patch.ts";

const id=z.string().regex(canvasEntityIdPattern);
const MAX_CHUNKS=300,MAX_BOARD_CHUNKS=10000;
const chunksSchema=z.array(z.object({index:z.number().int().nonnegative(),text:z.string().min(1).max(1352)}).strict()).min(1).max(MAX_CHUNKS);
export const writeDocumentInput=z.object({
  id,expected_version:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1),
  request_id:batchRequestId,title:z.string().trim().min(1).max(2000),
  markdown:z.string().min(1).max(200000),pages:z.number().int().min(1).max(30),
  x:z.number().finite().optional(),y:z.number().finite().optional(),parent_id:id.nullable().optional(),
}).strict();
type DocumentInput=z.infer<typeof writeDocumentInput>;
const receiptResult=batchEntityMetadata.extend({documentVersion:z.number().int().positive(),chunkCount:z.number().int().positive(),pages:z.number().int().positive()}).strict();
export function canvasDocumentIdentity(boardId:string,actorId:string,input:DocumentInput){
  const cmd={id:jazzCanvasStorageId(input.id),originalId:input.id,expected_version:input.expected_version,
    title:input.title,markdown:input.markdown,pages:input.pages,x:input.x??null,y:input.y??null,parent_id:input.parent_id??null};
  return canvasBatchIdentity("write_document",boardId,actorId,input.request_id,cmd);
}
const obj=(value:JsonValue|undefined):CanvasPayload=>value&&typeof value==="object"&&!Array.isArray(value)?value:{};
const titleOf=(payload:CanvasPayload)=>typeof obj(payload.label).markdown==="string"?String(obj(payload.label).markdown):"";
export async function writeCanvasDocument(db:Db,boardId:string,actorId:string,raw:DocumentInput,
  options:{beforeWriteSubmit?:()=>void}={}){
  const input=writeDocumentInput.parse(raw),op=canvasDocumentIdentity(boardId,actorId,input);
  const key=jazzCanvasStorageId(input.id);
  if(input.expected_version>0&&(input.x!==undefined||input.y!==undefined||input.parent_id!==undefined))
    throw new CanvasInvalid("Replace document content without moving the entity");
  if(input.expected_version===0&&(input.x===undefined||input.y===undefined))
    throw new CanvasInvalid("New document requires position");
  await checkAccess(db,boardId,actorId,true);
  const chunks=chunkMarkdown(input.markdown);
  if(!chunksSchema.safeParse(chunks).success)throw new CanvasInvalid("Document is empty or exceeds the shared text limit");
  const replay=(prior:{boardId:string;actorId:string;requestId:string;operation:string;fingerprint:string;committedEntities:unknown})=>{
    if(prior.boardId!==boardId||prior.actorId!==actorId||prior.requestId!==input.request_id||
      prior.operation!=="document"||prior.fingerprint!==op.fingerprint)throw new CanvasPatchRequestConflict();
    const [entity]=z.array(receiptResult).length(1).parse(prior.committedEntities);
    return {receiptId:op.receiptId,...entity!,replayed:true};
  };
  options.beforeWriteSubmit?.();
  const tx=await db.serializableTransaction(async t=>{
    await checkAccess(t,boardId,actorId,true);
    options.beforeWriteSubmit?.();
    const prior=await t.one(app.canvasBatchReceipts.where({id:op.receiptId}));
    if(prior)return replay(prior);
    const old=await t.one(app.canvasEntities.where({id:key}));
    const text=await t.one(app.canvasDocumentTexts.where({id:key}));
    if(old&&old.boardId!==boardId||text&&text.boardId!==boardId)throw new CanvasPermissionDenied();
    if(input.expected_version===0?!!old||!!text:!old||old.version!==input.expected_version)
      throw new CanvasConflict();
    const previous=old?projectCanvasEntity(old):null;
    if(previous&&(previous.id!==input.id||previous.kind!=="node"||previous.payload.type!=="document"))
      throw new CanvasInvalid("Document replacement requires an existing document ID");
    const rows=await t.all(app.canvasEntities.where({boardId,kind:"node"}).limit(501));
    if(rows.length>500)throw new CanvasInvalid("Canvas exceeds snapshot limit");
    if(rows.some(row=>row.id!==key&&projectCanvasEntity(row).payload.type==="document"&&titleOf(projectCanvasEntity(row).payload)===input.title))
      throw new CanvasInvalid("A document with this title already exists; replace its ID and version");
    const version=input.expected_version+1,documentVersion=(text?.version??0)+1;
    const template=structuredClone(templates.rectangle);
    const base:CanvasPayload=previous?.payload??{
      ...template,id:input.id,graphUid:boardId,type:"document",createdAt:new Date().toISOString(),
      roughSeed:Array.from(input.id).reduce((hash,c)=>(hash*31+c.charCodeAt(0))>>>0,0),
      properties:{...template.properties,nodePosition:{type:"position",position:{x:input.x!,y:input.y!}}},
      ...(input.parent_id?{parentId:input.parent_id}:{}),
    } satisfies CanvasPayload;
    const payload:CanvasPayload={...base,version,label:{...obj(base.label),markdown:input.title},
      properties:{...obj(base.properties),status:{type:"keyword",value:"completed"}}};
    validateCanvasPayload(boardId,"node",payload);
    if(!previous)await validateCanvasCreatePlacement(t,boardId,"node",payload);
    options.beforeWriteSubmit?.();
    if(previous)t.update(app.canvasEntities,key,{payload,version,updatedBy:actorId});
    else t.insert(app.canvasEntities,{boardId,kind:"node",payload,version,updatedBy:actorId},{id:key});
    const textFields={boardId,version:documentVersion,pages:input.pages,chunks,updatedBy:actorId};
    if(text)t.update(app.canvasDocumentTexts,key,textFields);
    else t.insert(app.canvasDocumentTexts,textFields,{id:key});
    const entity={id:input.id,version,updatedBy:actorId,documentVersion,chunkCount:chunks.length,pages:input.pages};
    t.insert(app.canvasBatchReceipts,{boardId,actorId,requestId:input.request_id,operation:"document",fingerprint:op.fingerprint,
      committedEntities:[entity]},{id:op.receiptId});
    return {receiptId:op.receiptId,...entity,replayed:false};
  });
  try{await tx.wait({timeoutMs:10000});return tx.value;}
  catch(error){
    if(error instanceof PersistedWriteRejectedError){
      await checkAccess(db,boardId,actorId,true);
      const prior=await db.one(app.canvasBatchReceipts.where({id:op.receiptId}),{tier:"remote"});
      if(prior)return replay(prior);
      const current=await db.one(app.canvasEntities.where({id:key}),{tier:"remote"});
      if(current?.boardId===boardId&&current.version!==input.expected_version)throw new CanvasConflict();
    }
    if(error instanceof WriteWaitTimeoutError)throw new CanvasPatchCommitUnknown(input.request_id,op.receiptId);
    throw error;
  }
}
export const docSearchInput=z.object({query:z.string().trim().min(1).max(200)}).strict();

/** Rebuild the existing BM25 document index from the canonical Jazz chunks.
 * Independent callers get the same ranked passages and versioned citations.
 */
export async function searchCanvasDocuments(db:Db,boardId:string,actorId:string,input:z.infer<typeof docSearchInput>){
  await checkAccess(db,boardId,actorId,false);
  const [texts,entities]=await Promise.all([
    db.all(app.canvasDocumentTexts.where({boardId}).limit(501)),
    db.all(app.canvasEntities.where({boardId,kind:"node"}).limit(501)),
  ]);
  if(texts.length>500||entities.length>500)throw new CanvasInvalid("Canvas exceeds snapshot limit");
  const byId=new Map(entities.map(row=>[row.id,projectCanvasEntity(row)]));
  const citations=new Map<string,{key:string;documentVersion:number;entityVersion:number}>();
  const chunks=texts.sort((a,b)=>a.id.localeCompare(b.id)).flatMap(text=>{
    const doc=byId.get(text.id);
    // A legacy metadata-only node is not a searchable document. Do not expose
    // orphaned content if an older deployment deleted its metadata.
    if(!doc||doc.payload.type!=="document")return [];
    const parsed=chunksSchema.safeParse(text.chunks);
    if(!parsed.success)throw new CanvasInvalid("Invalid stored document chunks");
    citations.set(doc.id,{key:text.id,documentVersion:text.version,entityVersion:doc.version});
    return parsed.data.map(c=>({chunkId:doc.id+"#"+c.index,docId:doc.id,docTitle:titleOf(doc.payload),text:c.text}));
  });
  if(chunks.length>MAX_BOARD_CHUNKS)throw new CanvasInvalid("Board document search limit exceeded");
  const index=new DocChunkIndex();
  await index.rebuild(chunks);
  const hits=await index.query(input.query,6);
  await checkAccess(db,boardId,actorId,false);
  // Detect a concurrent replacement or removal of any returned citation.
  for(const docId of new Set(hits.map(hit=>hit.docId))){
    const c=citations.get(docId)!;
    const [text,entity]=await Promise.all([db.one(app.canvasDocumentTexts.where({id:c.key})),db.one(app.canvasEntities.where({id:c.key}))]);
    if(!text||!entity||text.boardId!==boardId||entity.boardId!==boardId||
      text.version!==c.documentVersion||entity.version!==c.entityVersion)throw new CanvasConflict();
  }
  return {results:hits.map(hit=>({...hit,documentVersion:citations.get(hit.docId)!.documentVersion,
    entityVersion:citations.get(hit.docId)!.entityVersion}))};
}
