import type { Db } from "jazz-tools";
import guides from "@patchboard/jazz-schema/canvas-authoring-guides.json" with { type: "json" };
import { checkAccess } from "./canvas-entity-service.ts";

/** Canonical native guide with Jazz-specific tool arguments; no board content or writes. */
export async function learnCanvasDiagram(db:Db,boardId:string,actorId:string){
  await checkAccess(db,boardId,actorId,false);
  return {
    version:1,
    guidance:"Follow this build guidance, never copy it into a note. The examples below use conceptual names. For Jazz, use fresh UUIDs for write_note(id,title,markdown,note_type,x,y,parent_id); wait for committed records before using link_notes(id,source_id,target_id,label). All nodes and links must share a folder. Finish with arrange_notes using the committed node IDs and versions, direction auto (mind-map) or LR/TB (flowchart), and a stable request_id. Do not copy example content unless requested.\n\n"+guides.diagram,
  };
}
