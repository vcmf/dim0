import test from "node:test";
import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {mkdtemp,rm} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {createJazz,sqlite} from "jazz-tools/backend";
import {app} from "@patchboard/jazz-schema";
import permissions from "@patchboard/jazz-schema/private.permissions.json" with {type:"json"};
import {createTypedCanvasNote,createCanvasFolder} from "../src/canvas-note-create.ts";
import {createCanvasLink} from "../src/canvas-link-create.ts";
import {formatCanvasEntity,formatCanvasInput,canvasFormatIdentity} from "../src/canvas-format.ts";
import {describeCanvasBoard,getCanvasEntity,CanvasConflict,CanvasInvalid,CanvasPermissionDenied} from "../src/canvas-entity-service.ts";
import {CanvasPatchRequestConflict} from "../src/canvas-versioned-patch.ts";
import {installGrantAdmissionLedger,admitVerifiedMcpGrant} from "../src/account-adapters/grant-admission.ts";
import {beginProtectedMcpWriteLease,reconcileTerminatedCanvasWriteLease} from "../src/account-adapters/grant-write-drain.ts";

process.env.JAZZ_APP_DIR=new URL("../../../packages/jazz-schema",import.meta.url).pathname;
test("typed formatting preserves content and groups, reattaches only same-layer nodes, and reconciles exact receipts",async()=>{
  const path=await mkdtemp(join(tmpdir(),"jazz-format-"));
  const server=await createJazz({app,permissions,store:sqlite({path}),authenticate:()=>null}).ready();
  const sql=new DatabaseSync(":memory:"),db=server.db,boardId=randomUUID(),owner=randomUUID(),viewer=randomUUID();
  const pos=(title,parent_id=null)=>({id:randomUUID(),title,x:5,y:8,parent_id});
  const note=(title,parent_id=null)=>createTypedCanvasNote(db,boardId,owner,{...pos(title,parent_id),markdown:title,note_type:"sheet"});
  const run=(input,actor=owner)=>formatCanvasEntity(db,boardId,actor,input);
  const read=id=>getCanvasEntity(db,boardId,viewer,id);
  try{
    await db.insert(app.boards,{title:"Formatting",ownerId:owner},{id:boardId}).wait({tier:"global"});
    await db.insert(app.boardMembers,{boardId,userId:viewer,role:"viewer"}).wait({tier:"global"});
    assert.deepEqual(await describeCanvasBoard(db,boardId,viewer),{board_id:boardId,title:"Formatting"});
    await assert.rejects(()=>describeCanvasBoard(db,boardId,randomUUID()),CanvasPermissionDenied);
    const a=await note("A"),b=await note("B"),c=await note("C");
    const folder=await createCanvasFolder(db,boardId,owner,pos("Folder")),nested=await note("Nested",folder.id);
    const link=await createCanvasLink(db,boardId,owner,{id:randomUUID(),source_id:a.id,target_id:b.id});
    const input={entity_id:a.id,expected_version:1,request_id:randomUUID(),patch:{
      position:{x:120,y:300},size:{width:520,height:380},z_index:10,pinned:true,style:{strokeColor:"#abcdef",fontSize:"XL",opacity:90}}};
    assert.equal(formatCanvasInput.safeParse({...input,patch:{style:{groupIds:[]}}}).success,false);
    assert.equal(formatCanvasInput.safeParse({...input,patch:{parentId:folder.id}}).success,false);
    assert.equal(formatCanvasInput.safeParse({...input,patch:{size:{width:0,height:5}}}).success,false);
    await assert.rejects(()=>run(input,viewer),CanvasPermissionDenied);
    await assert.rejects(()=>run({...input,patch:{style:{pathStyle:"straight"}}}),CanvasInvalid);
    const receipt=await run(input);
    assert.equal(receipt.entities[0].version,2);
    const actual=await read(a.id);
    assert.deepEqual(actual.payload,{...a.payload,version:2,style:{...a.payload.style,...input.patch.style},
      properties:{...a.payload.properties,nodePosition:{type:"position",position:input.patch.position},nodeSize:{type:"size",size:input.patch.size},
        nodeZIndex:{type:"number",number:10},pinned:{type:"boolean",boolean:true}}});
    assert.deepEqual(await run({...input,patch:{...input.patch,style:{opacity:90,fontSize:"XL",strokeColor:"#abcdef"}}}),{...receipt,replayed:true});
    await assert.rejects(()=>run({...input,request_id:randomUUID()}),CanvasConflict);
    await assert.rejects(()=>run({...input,patch:{pinned:false}}),CanvasPatchRequestConflict);
    const reconnect={entity_id:link.id,expected_version:1,request_id:randomUUID(),patch:{endpoints:{source_id:a.id,target_id:c.id},link_label:"new",style:{pathStyle:"straight",targetArrowhead:"none"}}};
    await assert.rejects(()=>run({...reconnect,patch:{endpoints:{source_id:a.id,target_id:nested.id}}}),CanvasInvalid);
    sql.exec("CREATE TABLE patchboard_oauth_grant(id TEXT PRIMARY KEY,user_id TEXT NOT NULL,client_id TEXT NOT NULL,board_id TEXT NOT NULL,created_at_ms INTEGER NOT NULL,revoked_at_ms INTEGER)");
    installGrantAdmissionLedger(sql);
    const grant={id:randomUUID(),userId:owner,clientId:"format-test",boardId};
    sql.prepare("INSERT INTO patchboard_oauth_grant(id,user_id,client_id,board_id,created_at_ms) VALUES(?,?,?,?,?)").run(grant.id,grant.userId,grant.clientId,grant.boardId,Date.now());
    const admission=admitVerifiedMcpGrant(sql,grant,new Set(["board:read","board:write"]));
    const lease=beginProtectedMcpWriteLease(sql,admission,grant,{tool:"format_canvas_entity",identity:canvasFormatIdentity(boardId,owner,reconnect)});
    assert.ok(lease);
    assert.deepEqual(await reconcileTerminatedCanvasWriteLease(sql,db,lease.id,{workerTerminated:true}),{status:"NO_RECEIPT",settled:false});
    const reconnected=await run(reconnect);
    const changed=await read(link.id);
    assert.equal(changed.version,2);assert.equal(changed.payload.source,a.id);assert.equal(changed.payload.target,c.id);
    assert.equal(changed.payload.label.markdown,"new");assert.equal(changed.payload.style.pathStyle,"straight");
    assert.deepEqual(await run(reconnect),{...reconnected,replayed:true});
    assert.deepEqual(await reconcileTerminatedCanvasWriteLease(sql,db,lease.id,{workerTerminated:true}),{status:"PROVED_COMMITTED",settled:true});
    assert.deepEqual(await read(b.id),b);
    const slide=await createTypedCanvasNote(db,boardId,owner,{...pos("Slide"),markdown:"",note_type:"slide"});
    assert.equal(slide.payload.properties.slideName.text,"Slide");
    await run({entity_id:slide.id,expected_version:1,request_id:randomUUID(),patch:{slide_name:"Introduction"}});
    assert.equal((await read(slide.id)).payload.properties.slideName.text,"Introduction");
  }finally{sql.close();await server.close();await rm(path,{recursive:true,force:true});}
});
