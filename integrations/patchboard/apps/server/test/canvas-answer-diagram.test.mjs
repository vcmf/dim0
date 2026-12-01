import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJazz, sqlite } from "jazz-tools/backend";
import { app } from "@patchboard/jazz-schema";
import permissions from "@patchboard/jazz-schema/private.permissions.json" with {type:"json"};
import { createAnswerDiagram } from "../src/canvas-answer-diagram.ts";
import { CanvasConflict, CanvasInvalid, CanvasPermissionDenied, listCanvasEntities } from "../src/canvas-entity-service.ts";
import { CanvasPatchRequestConflict } from "../src/canvas-versioned-patch.ts";
import { createCanvasFolder, createTypedCanvasNote } from "../src/canvas-note-create.ts";

process.env.JAZZ_APP_DIR=new URL("../../../packages/jazz-schema",import.meta.url).pathname;
const open=path=>createJazz({app,permissions,store:sqlite({path}),authenticate:()=>null}).ready();
const plan=(kind,parent_id=null)=>{
  const nodes=[{id:randomUUID(),title:"A",markdown:"first"},{id:randomUUID(),title:"B",markdown:"second"}];
  return {request_id:randomUUID(),kind,parent_id,nodes,
    links:[{id:randomUUID(),source_id:nodes[0].id,target_id:nodes[1].id,label:"relates"}]};
};
for(const kind of ["Mapify","Schemify"]){
  test(kind+" atomic creation: abort, exact replay, lost response and restart",async()=>{
    const path=await mkdtemp(join(tmpdir(),"jazz-answer-diagram-"));
    let server=await open(path);
    const board=randomUUID(),other=randomUUID(),actor=randomUUID(),viewer=randomUUID();
    try{
      const db=server.db;
      await db.insert(app.boards,{title:"Diagram",ownerId:actor},{id:board}).wait({tier:"global"});
      await db.insert(app.boards,{title:"Other",ownerId:actor},{id:other}).wait({tier:"global"});
      await db.insert(app.boardMembers,{boardId:board,userId:viewer,role:"viewer"}).wait({tier:"global"});
      const folder=await createCanvasFolder(db,board,actor,{id:randomUUID().replaceAll("-",""),title:"Folder",x:0,y:0,parent_id:null});
      const previous=await createTypedCanvasNote(db,board,actor,{id:randomUUID(),title:"Existing",markdown:"Existing",note_type:"rectangle",x:10,y:100,parent_id:folder.id});
      const command=plan(kind,folder.id);
      const run=(input=command,opts={},who=actor,target=board)=>createAnswerDiagram(server.db,target,who,input,opts);
      const all=()=>listCanvasEntities(server.db,board,actor);
      const before=await all();
      // Real transaction throws after node inserts were staged. No nodes, links
      // or receipt may become visible, even to another authorized collaborator.
      let entered=false;
      await assert.rejects(()=>run(command,{beforeFirstLink:()=>{entered=true;throw Error("Injected before first link");}}),/Injected before first link/);
      assert.equal(entered,true);
      assert.deepEqual(await all(),before);
      assert.deepEqual(await listCanvasEntities(db,board,viewer),before);
      assert.equal((await db.all(app.canvasBatchReceipts.where({boardId:board}))).length,0);
      // The application retries the *same* command; the original successful
      // response is intentionally treated as lost.
      const committed=await run();
      assert.equal(committed.replayed,false);
      assert.equal(committed.entities.length,3);
      const after=await all();
      assert.equal(after.length,before.length+3);
      const expected=[...command.nodes,...command.links].map(e=>e.id).sort();
      assert.deepEqual(committed.entities.map(e=>e.id).sort(),expected);
      const created=after.filter(e=>expected.includes(e.id));
      assert.ok(created.every(e=>e.version===1&&e.payload.parentId===folder.id));
      const newLink=created.find(e=>e.kind==="link");
      assert.equal(newLink.payload.source,command.nodes[0].id);
      assert.equal(newLink.payload.target,command.nodes[1].id);
      const oldBottom=previous.payload.properties.nodePosition.position.y+previous.payload.properties.nodeSize.size.height;
      assert.ok(created.filter(e=>e.kind==="node").every(e=>e.payload.properties.nodePosition.position.y>=oldBottom+80-1e-8));
      assert.deepEqual(await run(),{...committed,replayed:true});
      assert.deepEqual(await all(),after);
      assert.equal((await db.all(app.canvasBatchReceipts.where({boardId:board}))).length,1);
      await assert.rejects(()=>run({...command,nodes:command.nodes.map((n,i)=>i===0?{...n,title:"Changed"}:n)}),CanvasPatchRequestConflict);
      await assert.rejects(()=>run(command,{},viewer),CanvasPermissionDenied);
      await assert.rejects(()=>run(command,{},actor,other),CanvasPermissionDenied);
      await assert.rejects(()=>run({...command,request_id:randomUUID()}),CanvasConflict);
      const invalid=plan(kind,folder.id);invalid.links[0].target_id=randomUUID();
      await assert.rejects(()=>run(invalid),CanvasInvalid);
      assert.deepEqual(await all(),after);
      await server.close();server=await open(path);
      assert.deepEqual(await run(),{...committed,replayed:true});
      assert.deepEqual(await all(),after);
      // A deliberately new transform, unlike replay, has a new request and IDs.
      const fresh=await run(plan(kind,folder.id));
      assert.equal(fresh.replayed,false);assert.equal((await all()).length,after.length+3);
    }finally{await server.close();await rm(path,{recursive:true,force:true});}
  });
}
