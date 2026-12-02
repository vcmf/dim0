import { z } from "zod";
import dagre from "@dagrejs/dagre";
import type { Db, JsonValue } from "jazz-tools";
import { bboxCenter, dagrePositions, layoutCluster, DEFAULT_LAYOUT_SPACING, type SimpleEdge, type XY } from "@patchboard/jazz-schema/canvas-layout-core";
import { checkAccess, listCanvasEntities, CanvasInvalid, CanvasPermissionDenied, CanvasConflict,
  canvasEntityIdPattern, jazzCanvasStorageId, type CanvasEntity, type CanvasPayload } from "./canvas-entity-service.ts";
import { batchTarget, batchRequestId, canonicalBatchTargets, canvasBatchIdentity, batchEntityMetadata, executeCanvasBatch } from "./canvas-batch-command.ts";

export const arrangeNotesInput=z.object({
  entities:z.array(batchTarget).min(2).max(60),
  direction:z.enum(["auto","LR","RL","TB","BT"]).default("auto"),
  placement:z.literal("below_content").optional(),
  request_id:batchRequestId,
  preview:z.boolean().default(false),
}).strict();
type Input=z.infer<typeof arrangeNotesInput>;
const point=z.object({x:z.number().finite(),y:z.number().finite()}).strict();
const bounds=point.extend({w:z.number().positive().finite(),h:z.number().positive().finite()}).strict();
const results=z.array(batchEntityMetadata.extend({position:point,bounds}).strict()).min(2).max(60);
type Projection=z.infer<typeof results>[number];
const canonical=(input:Input)=>({entities:canonicalBatchTargets(input.entities),direction:input.direction,...(input.placement?{placement:input.placement}:{})});
export function canvasArrangeIdentity(boardId:string,actorId:string,input:Input){
  return canvasBatchIdentity("arrange_notes",boardId,actorId,input.request_id,canonical(input));
}
const object=(value:JsonValue|undefined):CanvasPayload=>value&&typeof value==="object"&&!Array.isArray(value)?value:{};
const finite=(value:JsonValue|undefined,fallback:number)=>typeof value==="number"&&Number.isFinite(value)?value:fallback;
const positive=(value:JsonValue|undefined,fallback:number)=>Math.max(1,finite(value,fallback));
const captionTypes=new Set(["folder","sheet","applet","mini-app","widget","code-sandbox","document"]);

/** World-space AABB of persisted card geometry plus the existing caption's
 * max three text-sm lines (20px each) and mt-2 (8px). No DOM measurement or
 * camera changes are implied; dynamic growth uses the last committed size.
 */
function geometry(entity:CanvasEntity){
  const properties=object(entity.payload.properties), style=object(entity.payload.style);
  const position=object(object(properties.nodePosition).position);
  const size=object(object(properties.nodeSize).size);
  const x=finite(position.x,0),y=finite(position.y,0);
  const w=positive(size.width,320),h=positive(size.height,180);
  const caption=captionTypes.has(String(entity.payload.type==="document"?"document":style.type))?68:0;
  const angle=finite(style.angle,0)*Math.PI/180;
  const cx=w/2,cy=h/2,c=Math.cos(angle),s=Math.sin(angle);
  const corners=[[0,0],[w,0],[0,h+caption],[w,h+caption]].map(([px,py])=>({
    x:cx+(px!-cx)*c-(py!-cy)*s,y:cy+(px!-cx)*s+(py!-cy)*c,
  }));
  const dx=Math.min(...corners.map(p=>p.x)),dy=Math.min(...corners.map(p=>p.y));
  const bw=Math.max(...corners.map(p=>p.x))-dx,bh=Math.max(...corners.map(p=>p.y))-dy;
  return {x,y,dx,dy,w:bw,h:bh};
}
function project(entity:CanvasEntity):Projection{
  const g=geometry(entity);
  return {id:entity.id,version:entity.version,updatedBy:entity.updatedBy,
    position:{x:g.x,y:g.y},bounds:{x:g.x+g.dx,y:g.y+g.dy,w:g.w,h:g.h}};
}
export async function planLayout(rows:ReadonlyMap<string,CanvasEntity>,selected:CanvasEntity[],direction:Input["direction"],placement?:Input["placement"]){
  const parent=selected[0]!.payload.parentId??null;
  if(selected.some(e=>e.kind!=="node"||(e.payload.parentId??null)!==parent))
    throw new CanvasInvalid("Arrange only nodes in the same folder");
  const gs=new Map(selected.map(e=>[e.id,geometry(e)]));
  const lookup=new Map(selected.map(e=>[jazzCanvasStorageId(e.id),e.id]));
  const edges:SimpleEdge[]=[];
  for(const [,edge] of [...rows.entries()].sort(([a],[b])=>a.localeCompare(b))){
    if(edge.kind!=="link")continue;
    const source=edge.payload.source,target=edge.payload.target;
    if(typeof source!=="string"||typeof target!=="string"||!canvasEntityIdPattern.test(source)||!canvasEntityIdPattern.test(target))continue;
    const a=lookup.get(jazzCanvasStorageId(source)),b=lookup.get(jazzCanvasStorageId(target));
    if(a&&b)edges.push({source:a,target:b});
  }
  const ids=selected.map(e=>e.id);
  const sizeOf=(id:string)=>gs.get(id)!;
  const positions=await layoutCluster(ids,edges,sizeOf,async (ids,edges,size,dir)=>
    dagrePositions(ids,edges,size,dir,DEFAULT_LAYOUT_SPACING,()=>new dagre.graphlib.Graph(),dagre.layout),direction);
  const oldCenter=bboxCenter(ids.map(id=>{const g=gs.get(id)!;return {x:g.x+g.dx,y:g.y+g.dy,w:g.w,h:g.h};}));
  const newCenter=bboxCenter(ids.map(id=>({...positions.get(id)!,w:gs.get(id)!.w,h:gs.get(id)!.h})));
  let offset={x:oldCenter.x-newCenter.x,y:oldCenter.y-newCenter.y};
  if(placement==="below_content"){
    // Place the complete cluster below the latest authoritative folder bounds.
    // Preview and commit use the same calculation; commit sees transaction rows.
    const chosen=new Set(selected.map(entity=>entity.id));
    let minX=Infinity,maxY=-Infinity;
    for(const entity of rows.values()){
      if(entity.kind!=="node"||chosen.has(entity.id)||(entity.payload.parentId??null)!==parent)continue;
      const g=geometry(entity);
      minX=Math.min(minX,g.x+g.dx);maxY=Math.max(maxY,g.y+g.dy+g.h);
    }
    const origin={x:Number.isFinite(minX)?minX:0,y:Number.isFinite(maxY)?maxY+80:0};
    const left=Math.min(...ids.map(id=>positions.get(id)!.x));
    const top=Math.min(...ids.map(id=>positions.get(id)!.y));
    offset={x:origin.x-left,y:origin.y-top};
  }
  const payloads=new Map<string,CanvasPayload>();
  for(const entity of selected){
    const g=gs.get(entity.id)!,p=positions.get(entity.id)!;
    const position:XY={x:p.x+offset.x-g.dx,y:p.y+offset.y-g.dy};
    if(!Number.isFinite(position.x)||!Number.isFinite(position.y))throw new CanvasInvalid("Invalid layout geometry");
    if(Math.abs(position.x-g.x)<1e-8&&Math.abs(position.y-g.y)<1e-8)continue;
    const properties=object(entity.payload.properties);
    payloads.set(jazzCanvasStorageId(entity.id),{...entity.payload,
      properties:{...properties,nodePosition:{...object(properties.nodePosition),type:"position",position}}});
  }
  return {payloads,project};
}
function union(entities:Projection[]){
  const x=Math.min(...entities.map(e=>e.bounds.x)),y=Math.min(...entities.map(e=>e.bounds.y));
  return {x,y,w:Math.max(...entities.map(e=>e.bounds.x+e.bounds.w))-x,
    h:Math.max(...entities.map(e=>e.bounds.y+e.bounds.h))-y};
}
/** Preview uses the same planner without writing. Commit recomputes under CAS. */
export async function arrangeCanvasNotes(db:Db,boardId:string,actorId:string,input:Input,
  options:{beforeWriteSubmit?:()=>void}={}){
  const cmd=canonical(input);
  if(new Set(cmd.entities.map(e=>e.entity_id)).size!==cmd.entities.length)throw new CanvasInvalid("Duplicate layout target");
  if(input.preview){
    await checkAccess(db,boardId,actorId,true);
    const all=await listCanvasEntities(db,boardId,actorId),rows=new Map(all.map(e=>[jazzCanvasStorageId(e.id),e]));
    const selected=cmd.entities.map(target=>{
      const entity=rows.get(target.entity_id);
      if(!entity)throw new CanvasPermissionDenied();
      if(entity.version!==target.expected_version)throw new CanvasConflict();
      return entity;
    });
    const planned=await planLayout(rows,selected,cmd.direction,cmd.placement);
    const entities=selected.map(entity=>project({...entity,payload:planned.payloads.get(jazzCanvasStorageId(entity.id))??entity.payload}));
    return {preview:true,entities,bounds:union(entities)};
  }
  const committed=await executeCanvasBatch(db,canvasArrangeIdentity(boardId,actorId,input),"arrange",
    cmd.entities,results,(rows,selected)=>planLayout(rows,selected,cmd.direction,cmd.placement),options);
  return {...committed,preview:false,bounds:union(committed.entities)};
}
