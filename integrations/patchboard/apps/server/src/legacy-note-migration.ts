/** Operator-only copy of legacy notes into the canonical canvas.
 * Compatibility source rows and request receipts are never edited.
 * Both apply and rollback require an exact current plan hash.
 */
import {createHash} from "node:crypto";
import type {Db,JsonValue} from "jazz-tools";
import {app} from "@patchboard/jazz-schema";
import templates from "@patchboard/jazz-schema/canvas-note-templates.json" with {type:"json"};
import {CanvasInvalid,CanvasPermissionDenied,jazzCanvasStorageId,canvasEntityIdPattern,validateCanvasPayload,type CanvasPayload} from "./canvas-entity-service.ts";
import {uuidFromHash} from "./canvas-versioned-patch.ts";

type Mode="plan"|"apply"|"rollback-plan"|"rollback";
type Reader=Pick<Db,"one"|"all">;
type Source={
  id:string;boardId:string;kind:"note"|"rect";text:string;
  authorId?:string|null;authorName?:string|null;
  x:number;y:number;width:number;height:number;fill:string;zIndex:number;
};
const hash=(value:unknown):string=>createHash("sha256").update(JSON.stringify(value,(_key,v)=>{
  if(v&&typeof v==="object"&&!Array.isArray(v))
    return Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]]));
  return v;
})).digest("hex");
function snapshot(row:Source){
  return {sourceTable:"shapes",id:row.id,boardId:row.boardId,kind:row.kind,text:row.text,
    authorId:row.authorId??null,authorName:row.authorName??null,
    x:row.x,y:row.y,width:row.width,height:row.height,fill:row.fill,zIndex:row.zIndex};
}
export function legacyCollisionId(boardId:string,sourceId:string){
  return uuidFromHash("sashai:legacy-canvas-note:v1",boardId,sourceId);
}
function payloadFor(row:Source,id:string,migratedAt:string):CanvasPayload{
  if(![row.x,row.y,row.width,row.height].every(Number.isFinite)||
    row.width<=0||row.height<=0||!Number.isSafeInteger(row.zIndex))
    throw new CanvasInvalid("Invalid legacy geometry");
  const template=structuredClone(templates.rectangle);
  const payload:CanvasPayload={
    ...template,id,graphUid:row.boardId,version:1,createdAt:migratedAt,
    roughSeed:Array.from(id).reduce((h,c)=>(h*31+c.charCodeAt(0))>>>0,0),
    minWidth:Math.min(template.minWidth,row.width),minHeight:Math.min(template.minHeight,row.height),
    content:{markdown:row.text},
    style:{...template.style,backgroundColor:row.fill},
    properties:{...template.properties,nodePosition:{type:"position",position:{x:row.x,y:row.y}},
      nodeSize:{type:"size",size:{width:row.width,height:row.height}},
      nodeZIndex:{type:"number",number:row.zIndex}},
  };
  validateCanvasPayload(row.boardId,"node",payload);
  return payload;
}
type Entry={
  sourceId:string;canvasId:string|null;collision:boolean;sourceHash:string|null;
  receiptIds:string[];status:"create"|"already_imported"|"rolled_back"|"blocked_collision"|
    "invalid_source"|"source_changed"|"source_missing"|"target_missing"|"target_changed"|
    "target_referenced"|"rollback";
  targetHash?:string;
};

/** Plan on the same transactional snapshot used for execution. No silent
 * truncation: larger boards require a separately reviewed migration window.
 */
async function collect(tx:Reader,boardId:string,actorId:string,rollback:boolean){
  const board=await tx.one(app.boards.where({id:boardId}));
  if(!board||board.ownerId!==actorId)throw new CanvasPermissionDenied();
  const [shapes,ledger,canvas,receipts]=await Promise.all([
    tx.all(app.shapes.where({boardId,kind:"note"}).limit(501)),
    tx.all(app.legacyCanvasNoteMigrations.where({boardId}).limit(501)),
    tx.all(app.canvasEntities.where({boardId}).limit(501)),
    tx.all(app.mcpRequests.where({boardId}).limit(5001)),
  ]);
  if(shapes.length>500||ledger.length>500||canvas.length>500||receipts.length>5000)
    throw new CanvasInvalid("Legacy migration exceeds reviewed snapshot limit");
  const sources=new Map(shapes.map(row=>[row.id,row]));
  const mappings=new Map(ledger.map(row=>[row.id,row]));
  const ids=[...new Set([...sources.keys(),...mappings.keys()])].sort();
  const entries:Entry[]=[];
  const reserved=new Set<string>();
  const receiptsBySource=new Map<string,string[]>();
  for(const receipt of receipts){
    const list=receiptsBySource.get(receipt.noteId)??[];
    list.push(receipt.id);receiptsBySource.set(receipt.noteId,list);
  }
  for(const ids of receiptsBySource.values())ids.sort();
  const linked=new Set<string>();
  for(const entity of canvas){
    if(!entity.payload||typeof entity.payload!=="object"||Array.isArray(entity.payload))continue;
    for(const field of ["source","target","parentId"]){
      const value=entity.payload[field];
      if(typeof value==="string"&&canvasEntityIdPattern.test(value))linked.add(jazzCanvasStorageId(value));
    }
  }
  for(const id of ids){
    const source=sources.get(id),prior=mappings.get(id);
    const sourceHash=source?hash(snapshot(source)):null;
    const receiptIds=receiptsBySource.get(id)??[];
    const entry:Entry={sourceId:id,canvasId:prior?.canvasId??id,collision:!!prior&&prior.canvasId!==id,sourceHash,receiptIds,status:"create"};
    if(prior){
      if(prior.state==="rolled_back")entry.status="rolled_back";
      else if(!source)entry.status="source_missing";
      else if(prior.sourceHash!==sourceHash||hash(prior.sourceReceiptIds)!==hash(receiptIds))entry.status="source_changed";
      else{
        const target=await tx.one(app.canvasEntities.where({id:prior.canvasId}));
        if(!target||target.boardId!==boardId)entry.status="target_missing";
        else {
          entry.targetHash=hash({version:target.version,updatedBy:target.updatedBy,payload:target.payload});
          if(target.version!==1||target.kind!=="node"||target.updatedBy!==prior.migratedBy||
            hash(target.payload)!==prior.initialPayloadHash)entry.status="target_changed";
          else if(rollback){
            const [state,text]=await Promise.all([
              tx.one(app.appletStates.where({id:prior.canvasId})),
              tx.one(app.canvasDocumentTexts.where({id:prior.canvasId})),
            ]);
            entry.status=linked.has(prior.canvasId)||state||text?"target_referenced":"rollback";
          }else entry.status="already_imported";
        }
      }
      entries.push(entry);continue;
    }
    if(rollback)continue; // Nothing imported for this source.
    if(!source){entry.status="source_missing";entries.push(entry);continue;}
    // An ID occupied by ANY canonical row is a collision, even across boards.
    // Never equate an unrelated existing payload to a migration receipt.
    if(await tx.one(app.canvasEntities.where({id}))||reserved.has(id)){
      entry.collision=true;
      const fallback=legacyCollisionId(boardId,id);
      entry.canvasId=fallback;
      if(await tx.one(app.canvasEntities.where({id:fallback}))||
        await tx.one(app.shapes.where({id:fallback}))||reserved.has(fallback)){
        entry.status="blocked_collision";entries.push(entry);continue;
      }
    }
    try{payloadFor(source,entry.canvasId!,"2000-01-01T00:00:00.000Z");}
    catch(error){if(!(error instanceof CanvasInvalid))throw error;entry.status="invalid_source";}
    if(entry.status==="create")reserved.add(entry.canvasId!);
    entries.push(entry);
  }
  const creates=entries.filter(e=>e.status==="create").length;
  if(canvas.length+creates>500)throw new CanvasInvalid("Legacy import would exceed canonical canvas snapshot limit");
  const planHash=hash({format:1,boardId,actorId,rollback,entries,sourceCount:shapes.length,canvasCount:canvas.length});
  return {entries,planHash,sourceCount:shapes.length,canvasCount:canvas.length,sources};
}
export async function migrateLegacyCanvasNotes(db:Db,input:{mode:Mode;boardId:string;actorId:string;expectedPlanHash?:string}){
  const {mode,boardId,actorId}=input;
  const rollback=mode==="rollback"||mode==="rollback-plan";
  const execute=mode==="apply"||mode==="rollback";
  if(!["plan","apply","rollback-plan","rollback"].includes(mode))throw new CanvasInvalid("Invalid migration mode");
  const tx=await db.serializableTransaction(async t=>{
    const plan=await collect(t,boardId,actorId,rollback);
    if(execute&&input.expectedPlanHash!==plan.planHash)throw new CanvasInvalid("Migration plan changed; rerun dry plan");
    let created=0,removed=0;
    if(execute){
      const migratedAt=new Date().toISOString();
      for(const entry of plan.entries){
        if(!rollback&&entry.status==="create"){
          const source=plan.sources.get(entry.sourceId)!;
          const canvasId=entry.canvasId!;
          const payload=payloadFor(source,canvasId,migratedAt);
          // Attribution distinguishes the historical author from the operator.
          // The original stored source snapshot and receipt IDs are immutable
          // provenance; updatedBy is the verified owner executing the import.
          t.insert(app.canvasEntities,{boardId,kind:"node",payload,version:1,updatedBy:actorId},{id:canvasId});
          t.insert(app.legacyCanvasNoteMigrations,{boardId,canvasId,
            sourceHash:entry.sourceHash!,sourceSnapshot:snapshot(source) satisfies JsonValue,
            sourceReceiptIds:entry.receiptIds,initialPayloadHash:hash(payload),
            migratedBy:actorId,migratedAt,state:"imported"},{id:entry.sourceId});
          created++;
        }else if(rollback&&entry.status==="rollback"){
          t.delete(app.canvasEntities,entry.canvasId!);
          t.update(app.legacyCanvasNoteMigrations,entry.sourceId,{state:"rolled_back",rolledBackBy:actorId});
          removed++;
        }
      }
    }
    const counts:Record<string,number>={};
    for(const entry of plan.entries)counts[entry.status]=(counts[entry.status]??0)+1;
    return {mode,boardId,planHash:plan.planHash,sourceCount:plan.sourceCount,
      canvasCountBefore:plan.canvasCount,canvasCountAfter:plan.canvasCount+created-removed,
      created,removed,collisions:plan.entries.filter(e=>e.collision).length,counts,entries:plan.entries};
  });
  await tx.wait({timeoutMs:10000});
  return tx.value;
}
