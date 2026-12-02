import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJazz, sqlite } from "jazz-tools/backend";
import { app } from "@patchboard/jazz-schema";
import permissions from "@patchboard/jazz-schema/private.permissions.json" with { type: "json" };
import { createCanvasFolder, createTypedCanvasNote } from "../src/canvas-note-create.ts";
import { createCanvasLink } from "../src/canvas-link-create.ts";
import { getCanvasEntity, CanvasConflict, CanvasPermissionDenied, CanvasInvalid } from "../src/canvas-entity-service.ts";
import { arrangeCanvasNotes, canvasArrangeIdentity } from "../src/canvas-layout.ts";
import { CanvasPatchRequestConflict } from "../src/canvas-versioned-patch.ts";
import { installGrantAdmissionLedger, admitVerifiedMcpGrant } from "../src/account-adapters/grant-admission.ts";
import { beginProtectedMcpWriteLease, reconcileTerminatedCanvasWriteLease } from "../src/account-adapters/grant-write-drain.ts";

process.env.JAZZ_APP_DIR = new URL("../../../packages/jazz-schema", import.meta.url).pathname;
test("shared layout previews then commits exact coordinates with atomic versions and receipt",async()=>{
  const path=await mkdtemp(join(tmpdir(),"jazz-layout-"));
  const server=await createJazz({app,permissions,store:sqlite({path}),authenticate:()=>null}).ready();
  const sql=new DatabaseSync(":memory:");
  const db=server.db,boardId=randomUUID(),owner=randomUUID(),viewer=randomUUID();
  const placement=(title,parent_id=null)=>({id:randomUUID(),title,x:5,y:8,parent_id});
  const note=(title,note_type="rectangle",parent_id=null)=>createTypedCanvasNote(db,boardId,owner,{...placement(title,parent_id),markdown:title,note_type});
  const read=id=>getCanvasEntity(db,boardId,viewer,id);
  const targets=entities=>entities.map(({id,version})=>({entity_id:id,expected_version:version}));
  const run=(input,actor=owner)=>arrangeCanvasNotes(db,boardId,actor,input);
  try{
    await db.insert(app.boards,{title:"Layout",ownerId:owner},{id:boardId}).wait({tier:"global"});
    await db.insert(app.boardMembers,{boardId,userId:viewer,role:"viewer"}).wait({tier:"global"});
    const folder=await createCanvasFolder(db,boardId,owner,placement("Folder"));
    const a=await note("A","sheet"),b=await note("B"),c=await note("C"),nested=await note("Nested","rectangle",folder.id);
    const link=await createCanvasLink(db,boardId,owner,{id:randomUUID(),source_id:a.id,target_id:b.id});
    const input={entities:targets([a,b,c]),direction:"LR",request_id:randomUUID(),preview:false};
    await assert.rejects(()=>run({...input,entities:targets([a,nested])}),CanvasInvalid);
    await assert.rejects(()=>run(input,viewer),CanvasPermissionDenied);
    const preview=await run({...input,preview:true});
    assert.equal(preview.preview,true);
    assert.equal((await db.all(app.canvasBatchReceipts.where({boardId}))).length,0);
    for(const old of [a,b,c])assert.deepEqual(await read(old.id),old);
    const boxes=preview.entities.map(e=>e.bounds);
    for(let i=0;i<boxes.length;i++)for(let j=i+1;j<boxes.length;j++){
      const a=boxes[i],b=boxes[j];
      assert.ok(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y,"selected bounds do not overlap");
    }
    sql.exec("CREATE TABLE patchboard_oauth_grant(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,client_id TEXT NOT NULL,board_id TEXT NOT NULL,created_at_ms INTEGER NOT NULL,revoked_at_ms INTEGER)");
    installGrantAdmissionLedger(sql);
    const grant={id:randomUUID(),userId:owner,clientId:"layout-test",boardId};
    sql.prepare("INSERT INTO patchboard_oauth_grant(id,user_id,client_id,board_id,created_at_ms) VALUES(?,?,?,?,?)").run(grant.id,grant.userId,grant.clientId,grant.boardId,Date.now());
    const admission=admitVerifiedMcpGrant(sql,grant,new Set(["board:read","board:write"]));
    const identity=canvasArrangeIdentity(boardId,owner,input);
    const lease=beginProtectedMcpWriteLease(sql,admission,grant,{tool:"arrange_notes",identity});
    assert.ok(lease);
    assert.deepEqual(await reconcileTerminatedCanvasWriteLease(sql,db,lease.id,{workerTerminated:true}),{status:"NO_RECEIPT",settled:false});
    const receipt=await run(input);
    assert.deepEqual(receipt.bounds,preview.bounds);
    for(const old of [a,b,c]){
      const next=receipt.entities.find(e=>e.id===old.id);
      assert.deepEqual(next.position,preview.entities.find(e=>e.id===old.id).position);
      const actual=await read(old.id);
      assert.equal(actual.version,next.version);
      assert.deepEqual(actual.payload,{...old.payload,version:next.version,properties:{...old.payload.properties,nodePosition:{...old.payload.properties.nodePosition,position:next.position}}});
    }
    assert.deepEqual(await read(link.id),link);
    assert.deepEqual(await read(nested.id),nested);
    assert.deepEqual(await run({...input,entities:[...input.entities].reverse()}),{...receipt,replayed:true});
    await assert.rejects(()=>run({...input,request_id:randomUUID()}),CanvasConflict);
    await assert.rejects(()=>run({...input,direction:"TB"}),CanvasPatchRequestConflict);
    assert.deepEqual(await reconcileTerminatedCanvasWriteLease(sql,db,lease.id,{workerTerminated:true}),{status:"PROVED_COMMITTED",settled:true});
    const anchored={entities:targets([await note("D"),await note("E")]),direction:"TB",placement:"below_content",request_id:randomUUID(),preview:false};
    const anchoredPreview=await run({...anchored,preview:true});
    const anchoredReceipt=await run(anchored);
    assert.deepEqual(anchoredReceipt.bounds,anchoredPreview.bounds);
    assert.ok(anchoredReceipt.bounds.y>=receipt.bounds.y+receipt.bounds.h+80-1e-8);
    assert.deepEqual(await run(anchored),{...anchoredReceipt,replayed:true});
    await assert.rejects(()=>run({...anchored,placement:undefined}),CanvasPatchRequestConflict);
  }finally{sql.close();await server.close();await rm(path,{recursive:true,force:true});}
});
