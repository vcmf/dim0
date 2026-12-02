import { z } from "zod";
import type { Db } from "jazz-tools";
import { CanvasInvalid, jazzCanvasStorageId, type CanvasEntity, type CanvasPayload } from "./canvas-entity-service.ts";
import { batchTarget, batchRequestId, canonicalBatchTargets, canvasBatchIdentity, batchEntityMetadata, executeCanvasBatch } from "./canvas-batch-command.ts";

export const groupCanvasInput = z.object({
  entities: z.array(batchTarget).min(1).max(100),
  mode: z.enum(["group","ungroup"]),
  group_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/),
  request_id: batchRequestId,
}).strict();
type GroupInput = z.infer<typeof groupCanvasInput>;
const results=z.array(batchEntityMetadata.extend({group_ids:z.array(z.string())}).strict()).min(1).max(100);

const styleOf = (entity: CanvasEntity): CanvasPayload => {
  const style=entity.payload.style;
  if(!style || typeof style!=="object" || Array.isArray(style))throw new CanvasInvalid("Entity has no canvas style");
  return style;
};
export function canvasGroupIds(entity: CanvasEntity): string[] {
  const style=entity.payload.style;
  if(!style || typeof style!=="object" || Array.isArray(style))return [];
  const ids=style.groupIds;
  if(ids===undefined)return [];
  if(!Array.isArray(ids)||ids.some(id=>typeof id!=="string"))throw new CanvasInvalid("Invalid group membership");
  return ids as string[];
}
const parentOf=(entity:CanvasEntity)=>entity.payload.parentId??null;
const canonical=(input:GroupInput)=>({entities:canonicalBatchTargets(input.entities),mode:input.mode,group_id:input.group_id});
export function canvasGroupIdentity(boardId:string,actorId:string,input:GroupInput){
  return canvasBatchIdentity("group_canvas_entities",boardId,actorId,input.request_id,canonical(input));
}

/** Group membership is already carried by native note/link style.groupIds. */
export function groupCanvasEntities(db:Db,boardId:string,actorId:string,input:GroupInput,
  options:{beforeWriteSubmit?:()=>void}={}){
  const cmd=canonical(input), op=canvasGroupIdentity(boardId,actorId,input);
  if(cmd.mode==="group"&&cmd.entities.length<2)throw new CanvasInvalid("Group at least two entities");
  return executeCanvasBatch(db,op,"group",cmd.entities,results,(rows,selected)=>{
    const parent=parentOf(selected[0]!);
    if(selected.some(entity=>parentOf(entity)!==parent))throw new CanvasInvalid("Group targets must share a folder");
    if(cmd.mode==="group" && [...rows.values()].some(entity=>parentOf(entity)!==parent&&canvasGroupIds(entity).includes(cmd.group_id)))
      throw new CanvasInvalid("Group ID already belongs to another folder");
    const payloads=new Map<string,CanvasPayload>();
    for(const entity of selected){
      const ids=canvasGroupIds(entity);
      const next=cmd.mode==="group"?(ids.includes(cmd.group_id)?ids:[...ids,cmd.group_id]):ids.filter(id=>id!==cmd.group_id);
      if(next.length===ids.length)continue;
      payloads.set(jazzCanvasStorageId(entity.id),{...entity.payload,style:{...styleOf(entity),groupIds:next}});
    }
    return {payloads,project:entity=>({id:entity.id,version:entity.version,updatedBy:entity.updatedBy,group_ids:canvasGroupIds(entity)})};
  },options);
}
