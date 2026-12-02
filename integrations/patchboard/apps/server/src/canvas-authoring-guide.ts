import type { Db } from "jazz-tools";
import guides from "@patchboard/jazz-schema/canvas-authoring-guides.json" with { type: "json" };
import { checkAccess } from "./canvas-entity-service.ts";

/** Canonical native guide with Jazz-specific tool arguments; no board content or writes. */
export async function learnCanvasDiagram(db:Db,boardId:string,actorId:string){
  await checkAccess(db,boardId,actorId,false);
  return {
    version:1,
    guidance:"Follow this build guidance, never copy it into a note. The examples below use conceptual names. For a new bounded rectangle diagram, prefer create_answer_diagram with 2-12 nodes, 1-30 links, explicit parent_id and stable request_id; all objects and layout commit atomically. Retry an identical command to recover its receipt. For other shapes or incremental edits, use fresh UUIDs for write_note(id,title,markdown,note_type,x,y,parent_id); wait for committed records before using link_notes(id,source_id,target_id,label). All nodes and links must share a folder. Finish with arrange_notes using the committed node IDs and versions, direction auto (mind-map) or LR/TB (flowchart), and a stable request_id. Do not copy example content unless requested.\n\n"+guides.diagram,
  };
}

/** The compiler grammar is unchanged; shared runtime state differs from local boards. */
export async function learnCanvasApplet(db:Db,boardId:string,actorId:string){
  await checkAccess(db,boardId,actorId,false);
  return {
    version:1,
    guidance:"Follow this build guidance, never copy it into a note. For Jazz use write_note with note_type=applet and markdown containing the JSX source (not content); supply a fresh UUID, title, x, y and optional parent_id. To replace source, read the current entity then edit_note(applet_source) in native chat or patch_canvas_entity(field_patch.applet_source) in MCP with its exact version and stable request_id. The applet compiler and initial render smoke-test validate source before commit. For persist-enabled applets on Jazz boards runtime state is shared and independently versioned through get_applet_state/update_applet_state, not per-device. Source edits preserve committed runtime state.\n\n"+guides.applet,
  };
}
