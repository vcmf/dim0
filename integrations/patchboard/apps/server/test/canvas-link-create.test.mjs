import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJazz, sqlite } from "jazz-tools/backend";
import { app } from "@patchboard/jazz-schema";
import permissions from "@patchboard/jazz-schema/private.permissions.json" with { type: "json" };
import template from "@patchboard/jazz-schema/canvas-link-template.json" with { type: "json" };
import { createCanvasFolder, createTypedCanvasNote } from "../src/canvas-note-create.ts";
import { createCanvasLink } from "../src/canvas-link-create.ts";
import { createCanvasEntity, getCanvasEntity, updateCanvasEntity, deleteCanvasEntity, CanvasConflict, CanvasPermissionDenied, CanvasHierarchyConflict, CanvasInvalid } from "../src/canvas-entity-service.ts";

process.env.JAZZ_APP_DIR = new URL("../../../packages/jazz-schema", import.meta.url).pathname;
test("typed attached links use native defaults, same-board/layer endpoints and preserve referential integrity", async () => {
  const path=await mkdtemp(join(tmpdir(),"jazz-link-"));
  const server=await createJazz({app,permissions,store:sqlite({path}),authenticate:()=>null}).ready();
  const db=server.db, boardId=randomUUID(), otherBoard=randomUUID(), owner=randomUUID(), viewer=randomUUID();
  const placement=(title,parent_id=null)=>({id:randomUUID().replaceAll("-",""),title,x:5,y:8,parent_id});
  const note=(title,parent_id=null,board=boardId)=>createTypedCanvasNote(db,board,owner,{...placement(title,parent_id),markdown:title});
  try {
    for(const id of [boardId,otherBoard])await db.insert(app.boards,{title:"Connections",ownerId:owner},{id}).wait({tier:"global"});
    await db.insert(app.boardMembers,{boardId,userId:viewer,role:"viewer"}).wait({tier:"global"});
    const folder=await createCanvasFolder(db,boardId,owner,placement("Folder"));
    const a=await note("A",folder.id), b=await note("B",folder.id), root=await note("Root"), foreign=await note("Foreign",null,otherBoard);
    const input={id:randomUUID(),source_id:a.id,target_id:b.id,label:"Connection",path_style:"straight",target_arrowhead:"barb"};
    const run=(args,actor=owner)=>createCanvasLink(db,boardId,actor,args);
    const link=await run(input);
    assert.deepEqual(link.payload,{...template,id:input.id,graphUid:boardId,createdAt:link.payload.createdAt,parentId:folder.id,source:a.id,target:b.id,label:{markdown:"Connection"},style:{...template.style,pathStyle:"straight",targetArrowhead:"barb"}});
    assert.equal(link.version,1);assert.equal(link.updatedBy,owner);
    assert.deepEqual(await getCanvasEntity(db,boardId,viewer,link.id),link);
    await assert.rejects(()=>run(input),CanvasConflict);
    await assert.rejects(()=>run({...input,id:randomUUID()},viewer),CanvasPermissionDenied);
    await assert.rejects(()=>run({...input,id:randomUUID(),target_id:foreign.id}),CanvasPermissionDenied);
    await assert.rejects(()=>run({...input,id:randomUUID(),target_id:root.id}),CanvasInvalid);
    await assert.rejects(()=>createCanvasEntity(db,{boardId,actorId:owner,kind:"link",payload:{...link.payload,id:randomUUID(),target:root.id}}),CanvasInvalid);
    await assert.rejects(()=>updateCanvasEntity(db,{boardId,actorId:owner,id:link.id,expectedVersion:1,payload:{...link.payload,target:root.id}}),CanvasInvalid);
    const del=entity=>deleteCanvasEntity(db,{boardId,actorId:owner,id:entity.id,expectedVersion:entity.version});
    await assert.rejects(()=>del(a),error=>error instanceof CanvasHierarchyConflict && error.code==="ENTITY_HAS_LINKS");
    assert.deepEqual(await getCanvasEntity(db,boardId,viewer,a.id),a);
    assert.deepEqual(await getCanvasEntity(db,boardId,viewer,link.id),link);
    await del(link);await del(a);
    assert.equal(await getCanvasEntity(db,boardId,viewer,a.id),null);
    assert.equal(await getCanvasEntity(db,boardId,viewer,link.id),null);
    // Existing free-point connections keep their native representation.
    const free=await createCanvasEntity(db,{boardId,actorId:owner,kind:"link",payload:{...template,id:randomUUID(),graphUid:boardId,source:"",target:"",properties:{startPoint:{type:"position",position:{x:1,y:2}},endPoint:{type:"position",position:{x:3,y:4}}}}});
    assert.equal(free.payload.source,"");
  } finally {await server.close();await rm(path,{recursive:true,force:true});}
});
