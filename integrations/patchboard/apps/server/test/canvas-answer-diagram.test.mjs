import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { installGrantAdmissionLedger, admitVerifiedMcpGrant } from "../src/account-adapters/grant-admission.ts";
import { beginProtectedMcpWriteLease, reconcileTerminatedCanvasWriteLease, outstandingMcpWrites } from "../src/account-adapters/grant-write-drain.ts";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJazz, sqlite } from "jazz-tools/backend";
import { app } from "@patchboard/jazz-schema";
import permissions from "@patchboard/jazz-schema/private.permissions.json" with {type:"json"};
import { createAnswerDiagram, resolveAnswerDiagram, canvasAnswerDiagramIdentity, CanvasDiagramCanceled } from "../src/canvas-answer-diagram.ts";
import { CanvasConflict, CanvasInvalid, CanvasPermissionDenied, listCanvasEntities, deleteCanvasEntity } from "../src/canvas-entity-service.ts";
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
      assert.deepEqual(await resolveAnswerDiagram(db,board,actor,command),
        {status:"committed",receipt:{...committed,replayed:true}});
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

for(const kind of ["Mapify","Schemify"]){
  test(kind+" missing-folder resolution fences the exact old command and reconciles its lease",async()=>{
    const path=await mkdtemp(join(tmpdir(),"jazz-answer-fence-"));
    const sql=new DatabaseSync(":memory:");
    let server=await open(path);
    const board=randomUUID(),other=randomUUID(),actor=randomUUID(),editor=randomUUID(),viewer=randomUUID();
    try{
      const db=server.db;
      await db.insert(app.boards,{title:"Diagram",ownerId:actor},{id:board}).wait({tier:"global"});
      await db.insert(app.boards,{title:"Other",ownerId:actor},{id:other}).wait({tier:"global"});
      await db.insert(app.boardMembers,{boardId:board,userId:editor,role:"editor"}).wait({tier:"global"});
      await db.insert(app.boardMembers,{boardId:board,userId:viewer,role:"viewer"}).wait({tier:"global"});
      const folderArgs={id:randomUUID(),title:"Empty folder",x:0,y:0,parent_id:null};
      const folder=await createCanvasFolder(db,board,actor,folderArgs);
      const foreign=await createCanvasFolder(db,other,actor,{...folderArgs,id:randomUUID()});
      const command=plan(kind,folder.id);
      const resolve=(input=command,who=actor)=>resolveAnswerDiagram(server.db,board,who,input);
      const run=(input=command,opts={})=>createAnswerDiagram(server.db,board,actor,input,opts);
      const read=()=>listCanvasEntities(server.db,board,actor);
      sql.exec("CREATE TABLE patchboard_oauth_grant(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,client_id TEXT NOT NULL,board_id TEXT NOT NULL,created_at_ms INTEGER NOT NULL,revoked_at_ms INTEGER)");
      installGrantAdmissionLedger(sql);
      const grant={id:randomUUID(),userId:actor,clientId:"diagram-lease",boardId:board};
      sql.prepare("INSERT INTO patchboard_oauth_grant(id,user_id,client_id,board_id,created_at_ms) VALUES(?,?,?,?,?)").run(grant.id,grant.userId,grant.clientId,grant.boardId,Date.now());
      const admission=admitVerifiedMcpGrant(sql,grant,new Set(["board:read","board:write"]));
      const reserve=input=>beginProtectedMcpWriteLease(sql,admission,grant,{tool:"create_answer_diagram",identity:canvasAnswerDiagramIdentity(board,actor,input)});
      const lease=reserve(command);assert.ok(lease);
      const reconcile=(held,workerTerminated=true)=>reconcileTerminatedCanvasWriteLease(sql,server.db,held.id,{workerTerminated});
      assert.deepEqual(await resolve(),{status:"pending_original_folder"});
      assert.deepEqual(await reconcile(lease),{status:"NO_RECEIPT",settled:false});
      await assert.rejects(()=>resolve(command,viewer),CanvasPermissionDenied);
      await assert.rejects(()=>resolve({...command,parent_id:foreign.id}),CanvasPermissionDenied);
      assert.equal((await db.all(app.canvasBatchReceipts.where({boardId:board}))).length,0);
      // A revoked admission at final pre-submit must leave no partial writes.
      let checks=0;
      await assert.rejects(()=>run(command,{beforeWriteSubmit:()=>{if(++checks===4)throw Error("Admission revoked before receipt");}}),/Admission revoked/);
      assert.equal(checks,4);
      assert.deepEqual((await read()).map(e=>e.id),[folder.id]);
      await deleteCanvasEntity(db,{boardId:board,actorId:editor,id:folder.id,expectedVersion:folder.version});
      const fenced=await resolve();
      assert.equal(fenced.status,"canceled");assert.equal(fenced.requestId,command.request_id);
      assert.equal((await read()).length,0);
      assert.deepEqual(await resolve(),fenced);
      await assert.rejects(()=>resolve({...command,nodes:command.nodes.map((n,i)=>i? n:{...n,title:"Different"})}),CanvasPatchRequestConflict);
      assert.deepEqual(await reconcile(lease,false),{status:"WORKER_MAY_STILL_COMMIT",settled:false});
      assert.deepEqual(await reconcile(lease),{status:"PROVED_CANCELED",settled:true});
      // A late submission is denied by the terminal receipt BEFORE folder
      // validation. Jazz itself also permanently tombstones deleted row IDs.
      await assert.rejects(()=>run(),CanvasDiagramCanceled);
      await server.close();server=await open(path);
      assert.deepEqual(await resolve(),fenced);
      await assert.rejects(()=>run(),CanvasDiagramCanceled);
      const replacement={...command,parent_id:null,request_id:randomUUID()};
      const replacementLease=reserve(replacement);assert.ok(replacementLease);
      const committed=await run(replacement);
      assert.equal(committed.entities.length,3);
      assert.deepEqual(await reconcile(replacementLease),{status:"PROVED_COMMITTED",settled:true});
      assert.equal(outstandingMcpWrites(sql,grant.id),0);
      assert.deepEqual(await run(replacement),{...committed,replayed:true});
      assert.deepEqual(await resolve(replacement),{status:"committed",receipt:{...committed,replayed:true}});
      assert.equal((await read()).length,3);
      assert.ok((await read()).every(e=>e.payload.parentId==null));
      assert.equal((await server.db.all(app.canvasBatchReceipts.where({boardId:board}))).length,2);
    }finally{sql.close();await server.close();await rm(path,{recursive:true,force:true});}
  });
}

test("a delayed diagram transaction cannot commit after an acknowledged cancellation fence",async()=>{
  const path=await mkdtemp(join(tmpdir(),"jazz-diagram-race-"));
  const server=await open(path);
  const db=server.db,board=randomUUID(),actor=randomUUID(),editor=randomUUID();
  let release,entered;
  const gate=new Promise(resolve=>{release=resolve;});
  const ready=new Promise(resolve=>{entered=resolve;});
  let pending;
  try{
    await db.insert(app.boards,{title:"Race",ownerId:actor},{id:board}).wait({tier:"global"});
    await db.insert(app.boardMembers,{boardId:board,userId:editor,role:"editor"}).wait({tier:"global"});
    const folder=await createCanvasFolder(db,board,actor,{id:randomUUID(),title:"A",x:0,y:0,parent_id:null});
    const command=plan("Mapify",folder.id);
    pending=createAnswerDiagram(db,board,actor,command,{beforeFirstLink:async()=>{entered();await gate;}})
      .then(receipt=>({receipt}),error=>({error}));
    await ready;
    const before=await listCanvasEntities(db,board,editor);
    assert.deepEqual(before.map(e=>e.id),[folder.id],"Staged nodes must not be visible");
    await deleteCanvasEntity(db,{boardId:board,actorId:editor,id:folder.id,expectedVersion:folder.version});
    const resolution=await resolveAnswerDiagram(db,board,actor,command);
    assert.equal(resolution.status,"canceled");
    release();
    const outcome=await pending;
    assert.ok(outcome.error,"Delayed transaction must not commit");
    assert.equal((await listCanvasEntities(db,board,actor)).length,0);
    assert.deepEqual(await resolveAnswerDiagram(db,board,actor,command),resolution);
    assert.equal((await db.all(app.canvasBatchReceipts.where({boardId:board}))).length,1);
    console.log("DIAGRAM_DELAYED_COMMIT_FENCED");
  }finally{release();if(pending)await pending;await server.close();await rm(path,{recursive:true,force:true});}
});
