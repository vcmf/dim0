import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJazz, sqlite } from "jazz-tools/backend";
import { app } from "@patchboard/jazz-schema";
import permissions from "@patchboard/jazz-schema/private.permissions.json" with { type: "json" };
import { createCanvasFolder, createTypedCanvasNote } from "../src/canvas-note-create.ts";
import { getCanvasEntity, updateCanvasEntity, deleteCanvasEntity, CanvasConflict, CanvasPermissionDenied, CanvasHierarchyConflict } from "../src/canvas-entity-service.ts";
import { moveCanvasEntities } from "../src/canvas-reparent.ts";

process.env.JAZZ_APP_DIR = new URL("../../../packages/jazz-schema", import.meta.url).pathname;
test("raw update cannot bypass reparent or erase folder identity; nonempty deletion is rejected atomically", async () => {
  const path = await mkdtemp(join(tmpdir(), "jazz-hierarchy-"));
  const server = await createJazz({app, permissions, store:sqlite({path}), authenticate:()=>null}).ready();
  const db = server.db;
  const boardId=randomUUID(), owner=randomUUID(), viewer=randomUUID();
  const placement=(title,parent_id=null)=>({id:randomUUID().replaceAll("-",""),title,x:5,y:8,parent_id});
  const code=expected=>error=>error instanceof CanvasHierarchyConflict && error.code===expected;
  try {
    await db.insert(app.boards,{title:"Hierarchy",ownerId:owner},{id:boardId}).wait({tier:"global"});
    await db.insert(app.boardMembers,{boardId,userId:viewer,role:"viewer"}).wait({tier:"global"});
    const folder=await createCanvasFolder(db,boardId,owner,placement("Folder"));
    const note=await createTypedCanvasNote(db,boardId,owner,{...placement("Child",folder.id),markdown:"Preserve"});
    const del=(entity,actorId=owner)=>deleteCanvasEntity(db,{boardId,actorId,id:entity.id,expectedVersion:entity.version});
    const update=(entity,payload)=>updateCanvasEntity(db,{boardId,actorId:owner,id:entity.id,expectedVersion:entity.version,payload});
    await assert.rejects(()=>del(folder),code("FOLDER_NOT_EMPTY"));
    await assert.rejects(()=>del(folder,viewer),CanvasPermissionDenied);
    await assert.rejects(()=>del({...folder,version:2}),CanvasConflict);
    await assert.rejects(()=>update(note,{...note.payload,parentId:null}),code("USE_MOVE_CANVAS_ENTITIES"));
    await assert.rejects(()=>update(folder,{...folder.payload,style:{...folder.payload.style,type:"rectangle"}}),code("FOLDER_TYPE_IMMUTABLE"));
    assert.deepEqual(await getCanvasEntity(db,boardId,viewer,note.id),note);
    assert.deepEqual(await getCanvasEntity(db,boardId,viewer,folder.id),folder);
    const move=await moveCanvasEntities(db,boardId,owner,{entities:[{entity_id:note.id,expected_version:1}],parent_id:null,request_id:randomUUID()});
    assert.equal(move.entities[0].version,2);
    assert.deepEqual(await del(folder),{id:folder.id,deleted:true});
    assert.equal(await getCanvasEntity(db,boardId,viewer,folder.id),null);
    const moved=await getCanvasEntity(db,boardId,viewer,note.id);
    assert.equal(moved.version,2);
    assert.equal(moved.payload.content.markdown,"Preserve");
    assert.equal(moved.payload.parentId,undefined);
  } finally {await server.close();await rm(path,{recursive:true,force:true});}
});
