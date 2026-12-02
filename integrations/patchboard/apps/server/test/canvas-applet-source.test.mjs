import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJazz, sqlite } from "jazz-tools/backend";
import { app } from "@patchboard/jazz-schema";
import permissions from "@patchboard/jazz-schema/private.permissions.json" with { type: "json" };
import { createTypedCanvasNote } from "../src/canvas-note-create.ts";
import { getCanvasEntity, CanvasConflict, CanvasPermissionDenied, CanvasInvalid } from "../src/canvas-entity-service.ts";
import { CanvasAppletInvalid } from "../src/canvas-applet-source.ts";
import { patchCanvasMarkdown,canvasPatchOperationIdentity,CanvasPatchRequestConflict } from "../src/canvas-versioned-patch.ts";
import { getSharedAppletState,saveSharedAppletState } from "../src/applet-state-service.ts";

process.env.JAZZ_APP_DIR=new URL("../../../packages/jazz-schema",import.meta.url).pathname;
test("typed applet authoring uses native compiler and smoke test, preserves state and commits one versioned source receipt",async()=>{
  const path=await mkdtemp(join(tmpdir(),"jazz-applet-source-"));
  const server=await createJazz({app,permissions,store:sqlite({path}),authenticate:()=>null}).ready();
  const db=server.db,boardId=randomUUID(),owner=randomUUID(),viewer=randomUUID(),id=randomUUID();
  const initial='<Widget state={{ count: 0 }} persist><div>{count}</div></Widget>';
  const updated='<Widget state={{ count: 0 }} persist><div>Count: {count}</div></Widget>';
  const invalid='<Widget><Nope/></Widget>';
  const smokeInvalid='<Widget data={{ n: 5 }}><Graph nodes={n} edges={[]} /></Widget>';
  const input={id,title:"Counter",note_type:"applet",markdown:initial,x:0,y:0};
  const read=()=>getCanvasEntity(db,boardId,viewer,id);
  try{
    await db.insert(app.boards,{title:"Applet",ownerId:owner},{id:boardId}).wait({tier:"global"});
    await db.insert(app.boardMembers,{boardId,userId:viewer,role:"viewer"}).wait({tier:"global"});
    for(const markdown of [invalid,smokeInvalid]){
      await assert.rejects(()=>createTypedCanvasNote(db,boardId,owner,{...input,markdown}),CanvasAppletInvalid);
      assert.equal(await read(),null);
    }
    await assert.rejects(()=>createTypedCanvasNote(db,boardId,viewer,input),CanvasPermissionDenied);
    const created=await createTypedCanvasNote(db,boardId,owner,input);
    assert.equal(created.payload.style.type,"applet");
    assert.equal(created.payload.content.markdown,initial);
    assert.deepEqual(await read(),created);
    const state=await saveSharedAppletState(db,{boardId,actorId:owner,noteId:id,expectedVersion:0,value:{count:7}});
    const command={boardId,actorId:owner,id,expectedVersion:1,requestId:randomUUID(),patch:{applet_source:updated}};
    assert.equal(canvasPatchOperationIdentity(command).field,"content.markdown");
    await assert.rejects(()=>patchCanvasMarkdown(db,{...command,patch:{applet_source:invalid}}),CanvasAppletInvalid);
    await assert.rejects(()=>patchCanvasMarkdown(db,{...command,patch:{content_markdown:updated}}),CanvasInvalid);
    await assert.rejects(()=>patchCanvasMarkdown(db,{...command,actorId:viewer}),CanvasPermissionDenied);
    assert.deepEqual(await read(),created);
    const committed=await patchCanvasMarkdown(db,command);
    assert.equal(committed.version,2);
    assert.deepEqual((await read()).payload,{...created.payload,version:2,content:{...created.payload.content,markdown:updated}});
    assert.deepEqual(await getSharedAppletState(db,boardId,viewer,id),state);
    assert.deepEqual(await patchCanvasMarkdown(db,command),{...committed,replayed:true});
    await assert.rejects(()=>patchCanvasMarkdown(db,{...command,requestId:randomUUID()}),CanvasConflict);
    await assert.rejects(()=>patchCanvasMarkdown(db,{...command,patch:{applet_source:initial}}),CanvasPatchRequestConflict);
    const ordinary=await createTypedCanvasNote(db,boardId,owner,{...input,id:randomUUID(),note_type:"rectangle",markdown:"Ordinary"});
    await assert.rejects(()=>patchCanvasMarkdown(db,{...command,id:ordinary.id,requestId:randomUUID()}),CanvasInvalid);
  }finally{await server.close();await rm(path,{recursive:true,force:true});}
});
