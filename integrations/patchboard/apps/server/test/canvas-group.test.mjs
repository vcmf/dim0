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
import { groupCanvasEntities, canvasGroupIdentity } from "../src/canvas-group.ts";
import { moveCanvasEntities } from "../src/canvas-reparent.ts";
import { CanvasPatchRequestConflict } from "../src/canvas-versioned-patch.ts";
import { installGrantAdmissionLedger, admitVerifiedMcpGrant } from "../src/account-adapters/grant-admission.ts";
import { beginProtectedMcpWriteLease, reconcileTerminatedCanvasWriteLease } from "../src/account-adapters/grant-write-drain.ts";

process.env.JAZZ_APP_DIR = new URL("../../../packages/jazz-schema", import.meta.url).pathname;
test("group and ungroup selected versioned entities atomically with stable receipts, unchanged geometry and layer constraints", async () => {
  const path=await mkdtemp(join(tmpdir(),"jazz-group-"));
  const server=await createJazz({app,permissions,store:sqlite({path}),authenticate:()=>null}).ready();
  const sql=new DatabaseSync(":memory:");
  const db=server.db,boardId=randomUUID(),owner=randomUUID(),viewer=randomUUID();
  const placement=(title,parent_id=null)=>({id:randomUUID(),title,x:5,y:8,parent_id});
  const note=(title,parent_id=null)=>createTypedCanvasNote(db,boardId,owner,{...placement(title,parent_id),markdown:title});
  const targets=entities=>entities.map(({id,version})=>({entity_id:id,expected_version:version}));
  const read=id=>getCanvasEntity(db,boardId,viewer,id);
  const run=(input,actor=owner)=>groupCanvasEntities(db,boardId,actor,input);
  try{
    await db.insert(app.boards,{title:"Grouping",ownerId:owner},{id:boardId}).wait({tier:"global"});
    await db.insert(app.boardMembers,{boardId,userId:viewer,role:"viewer"}).wait({tier:"global"});
    const folder=await createCanvasFolder(db,boardId,owner,placement("Folder"));
    const a=await note("A"),b=await note("B"),c=await note("C"),nested=await note("Nested",folder.id);
    const link=await createCanvasLink(db,boardId,owner,{id:randomUUID(),source_id:a.id,target_id:b.id});
    const group_id=randomUUID();
    const input={entities:targets([a,b,link,c]),mode:"group",group_id,request_id:randomUUID()};
    await assert.rejects(()=>run({...input,entities:targets([a,nested])}),CanvasInvalid);
    await assert.rejects(()=>run(input,viewer),CanvasPermissionDenied);
    const receipt=await run(input);
    assert.equal(receipt.entities.length,4);
    for(const old of [a,b,link,c]){
      const actual=await read(old.id);
      assert.deepEqual(actual,{...old,payload:{...old.payload,version:2,style:{...old.payload.style,groupIds:[group_id]}},version:2});
    }
    await assert.rejects(()=>run({...input,request_id:randomUUID()}),CanvasConflict);
    await assert.rejects(()=>run({...input,mode:"ungroup"}),CanvasPatchRequestConflict);
    assert.deepEqual(await run({...input,entities:[...input.entities].reverse()}),{...receipt,replayed:true});
    await assert.rejects(()=>moveCanvasEntities(db,boardId,owner,{entities:[{entity_id:c.id,expected_version:2}],parent_id:folder.id,request_id:randomUUID()}),CanvasInvalid);
    // Keep an unrelated membership while removing just the requested group.
    const extra=randomUUID();
    const second=await run({entities:targets([await read(a.id),await read(b.id)]),mode:"group",group_id:extra,request_id:randomUUID()});
    assert.equal(second.entities.length,2);
    const remove={entities:targets([await read(a.id),await read(b.id),await read(link.id),await read(c.id)]),mode:"ungroup",group_id,request_id:randomUUID()};
    sql.exec("CREATE TABLE patchboard_oauth_grant(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,client_id TEXT NOT NULL,board_id TEXT NOT NULL,created_at_ms INTEGER NOT NULL,revoked_at_ms INTEGER)");
    installGrantAdmissionLedger(sql);
    const grant={id:randomUUID(),userId:owner,clientId:"group-test",boardId};
    sql.prepare("INSERT INTO patchboard_oauth_grant(id,user_id,client_id,board_id,created_at_ms) VALUES(?,?,?,?,?)").run(grant.id,grant.userId,grant.clientId,grant.boardId,Date.now());
    const admission=admitVerifiedMcpGrant(sql,grant,new Set(["board:read","board:write"]));
    const identity=canvasGroupIdentity(boardId,owner,remove);
    const lease=beginProtectedMcpWriteLease(sql,admission,grant,{tool:"group_canvas_entities",identity});
    assert.ok(lease);
    assert.deepEqual(await reconcileTerminatedCanvasWriteLease(sql,db,lease.id,{workerTerminated:true}),{status:"NO_RECEIPT",settled:false});
    const undone=await run(remove);
    assert.equal(undone.replayed,false);
    assert.deepEqual((await read(a.id)).payload.style.groupIds,[extra]);
    assert.deepEqual((await read(link.id)).payload.style.groupIds,[]);
    assert.deepEqual((await read(c.id)).payload.style.groupIds,[]);
    assert.deepEqual(await reconcileTerminatedCanvasWriteLease(sql,db,lease.id,{workerTerminated:true}),{status:"PROVED_COMMITTED",settled:true});
    assert.deepEqual(await run(remove),{...undone,replayed:true});
    assert.equal((await db.all(app.canvasBatchReceipts.where({boardId}))).length,3);
  }finally{sql.close();await server.close();await rm(path,{recursive:true,force:true});}
});
