import {z} from "zod";
import type {Db,JsonValue} from "jazz-tools";
import {createInkGeometry} from "@canvas-harness/core";
import templates from "@patchboard/jazz-schema/canvas-note-templates.json" with {type:"json"};
import {CanvasInvalid,createCanvasEntity,type CanvasPayload} from "./canvas-entity-service.ts";
import {writeArtifactInput,imageReferenceInput,inkStrokeInput,connectorAnchorInput} from "./canvas-artifact-schemas.ts";
export {writeArtifactInput} from "./canvas-artifact-schemas.ts";

const object=(value:JsonValue|undefined):CanvasPayload=>value&&typeof value==="object"&&!Array.isArray(value)?value:{};

/** Canonical native NoteProperties image shape. No server-side media fetch. */
export function imageProperty(input:z.infer<typeof imageReferenceInput>,previous?:JsonValue):CanvasPayload{
  const old=object(object(previous).image);
  const caption=input.caption===undefined?old.caption:input.caption;
  return {type:"image",image:{url:input.url,...(typeof caption==="string"?{caption}:{})}};
}

/** Reuse the exact canvas-harness geometry implementation used on pointer-up.
 * Only normalized samples and bounds persist, not a second outline format.
 */
export function inkProperties(input:z.infer<typeof inkStrokeInput>){
  const {samples,size,thinning,smoothing,streamline}=input;
  const geometry=createInkGeometry(samples,size,{
    ...(thinning!==undefined?{thinning}:{}),
    ...(smoothing!==undefined?{smoothing}:{}),
    ...(streamline!==undefined?{streamline}:{}),
  });
  if(!geometry||![geometry.x,geometry.y,geometry.w,geometry.h].every(Number.isFinite)||geometry.w<=0||geometry.h<=0)
    throw new CanvasInvalid("Invalid ink geometry");
  const ink=geometry.ink;
  const inkData:CanvasPayload={type:ink.type,version:ink.version,size:ink.size,
    points:ink.points.map(([x,y,pressure])=>[x,y,pressure]),
    intrinsicWidth:ink.intrinsicWidth,intrinsicHeight:ink.intrinsicHeight,
    ...(ink.thinning!==undefined?{thinning:ink.thinning}:{}),
    ...(ink.smoothing!==undefined?{smoothing:ink.smoothing}:{}),
    ...(ink.streamline!==undefined?{streamline:ink.streamline}:{})};
  return {nodePosition:{type:"position",position:{x:geometry.x,y:geometry.y}},
    nodeSize:{type:"size",size:{width:geometry.w,height:geometry.h}},inkData};
}

/** Match the exact existing edgeToLink storage convention. */
export function flattenCanvasAnchor(input:z.infer<typeof connectorAnchorInput>){
  if("world_point" in input)return {nodeId:"",property:{type:"position",position:input.world_point,isLocalOffset:false}};
  return {nodeId:input.node_id,property:input.local_offset?
    {type:"position",position:input.local_offset,isLocalOffset:true}:undefined};
}
export function createCanvasArtifact(db:Db,boardId:string,actorId:string,raw:z.infer<typeof writeArtifactInput>,
  options:{beforeWriteSubmit?:()=>void}={}){
  const {id,title,parent_id,artifact}=writeArtifactInput.parse(raw);
  const template=structuredClone(templates[artifact.type]);
  const properties=artifact.type==="image"?{
    nodePosition:{type:"position",position:artifact.position},nodeSize:{type:"size",size:artifact.size},
    imageUrl:imageProperty(artifact.image),
  }:inkProperties(artifact.stroke);
  const {width,height}=properties.nodeSize.size;
  const payload:CanvasPayload={...template,id,graphUid:boardId,createdAt:new Date().toISOString(),
    roughSeed:Array.from(id).reduce((h,c)=>(h*31+c.charCodeAt(0))>>>0,0),
    label:{markdown:title},
    minWidth:Math.min(template.minWidth,width),minHeight:Math.min(template.minHeight,height),
    properties:{...template.properties,...properties},
    style:{...template.style,...(artifact.type==="ink"?{
      ...(artifact.stroke_color!==undefined?{strokeColor:artifact.stroke_color}:{}),
      ...(artifact.opacity!==undefined?{opacity:artifact.opacity}:{}),
    }:{})},
    ...(parent_id?{parentId:parent_id}:{}),
  };
  return createCanvasEntity(db,{boardId,actorId,kind:"node",payload,...options});
}
