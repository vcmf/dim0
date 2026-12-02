import test from "node:test";
import { CanvasPresence } from "../src/canvas-presence.ts";
import { createCanvasFolder } from "../src/canvas-note-create.ts";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { createJazz, sqlite } from "jazz-tools/backend";
import { app } from "@patchboard/jazz-schema";
import privatePermissions from "@patchboard/jazz-schema/private.permissions.json" with { type: "json" };
import {
  canvasBoardRole, createCanvasEntity, updateCanvasEntity, listCanvasEntities,
  getCanvasEntity, jazzCanvasStorageId, deleteCanvasEntity, CanvasConflict, CanvasPermissionDenied, listCanvasEntityPage,
} from "../src/canvas-entity-service.ts";

process.env.JAZZ_APP_DIR = new URL("../../../packages/jazz-schema", import.meta.url).pathname;

test("Jazz persists all Dim0 node/link fields, enforces roles and version checks", async () => {
  const path = await mkdtemp(join(tmpdir(), "dim0-jazz-canvas-"));
  const open = () => createJazz({
    app, permissions: privatePermissions, store: sqlite({ path }),
    authenticate: () => null,
  }).ready();
  let dbServer = await open();
  const ownerId = randomUUID(), editorId = randomUUID(), viewerId = randomUUID();
  const boardId = randomUUID(), nodeId = randomUUID(), linkId = randomUUID();
  const note = {
    id: nodeId, type: "note", version: 1, graphUid: boardId,
    label: { markdown: "Original title" },
    content: { markdown: "<Widget state={{ count: 0 }}>hello</Widget>" },
    properties: { nodePosition: { position: { x: -32.5, y: 170.25 }, type: "position" } },
    style: { type: "applet", custom: { preserved: true } },
  };
  try {
    await dbServer.db.insert(app.boards, { title: "Jazz canvas", ownerId }, { id: boardId }).wait({ tier: "global" });
    await dbServer.db.insert(app.boardMembers, { boardId, userId: editorId, role: "editor" }).wait({ tier: "global" });
    await dbServer.db.insert(app.boardMembers, { boardId, userId: viewerId, role: "viewer" }).wait({ tier: "global" });

    assert.equal(await canvasBoardRole(dbServer.db, boardId, ownerId), "owner");
    assert.equal(await canvasBoardRole(dbServer.db, boardId, editorId), "member");
    assert.equal(await canvasBoardRole(dbServer.db, boardId, viewerId), "viewer");
    await assert.rejects(
      () => canvasBoardRole(dbServer.db, boardId, randomUUID()),
      CanvasPermissionDenied,
    );
    await assert.rejects(
      () => canvasBoardRole(dbServer.db, randomUUID(), ownerId),
      CanvasPermissionDenied,
    );

    const created = await createCanvasEntity(dbServer.db, {
      boardId, actorId: editorId, kind: "node", payload: note,
    });
    assert.equal(created.id, nodeId);
    assert.equal(created.version, 1);

    // Dim0 generates 32-hex UUIDs for local canvas entities. The Jazz row
    // must use a canonical UUID without changing the external payload ID.
    const compactId = randomUUID().replaceAll("-", "");
    const compact = { ...note, id: compactId, label: { markdown: "Compact Dim0 ID" } };
    const compactCreated = await createCanvasEntity(dbServer.db, {
      boardId, actorId: ownerId, kind: "node", payload: compact,
    });
    assert.equal(compactCreated.id, compactId);
    assert.equal((await dbServer.db.one(app.canvasEntities.where({ id: jazzCanvasStorageId(compactId) })))?.payload.id, compactId);
    assert.equal((await getCanvasEntity(dbServer.db, boardId, viewerId, compactId))?.id, compactId);
    assert.ok((await listCanvasEntities(dbServer.db, boardId, ownerId)).some((entity) => entity.id === compactId));
    const compactUpdated = await updateCanvasEntity(dbServer.db, {
      boardId, actorId: ownerId, id: compactId, expectedVersion: 1,
      payload: { ...compact, label: { markdown: "Compact changed" } },
    });
    assert.equal(compactUpdated.version, 2);
    await deleteCanvasEntity(dbServer.db, { boardId, actorId: ownerId, id: compactId, expectedVersion: 2 });
    assert.equal(await getCanvasEntity(dbServer.db, boardId, ownerId, compactId), null);

    const link = {
      id: linkId, type: "link", version: 1, graphUid: boardId,
      source: nodeId, target: nodeId, properties: {}, style: {},
    };
    await createCanvasEntity(dbServer.db, {
      boardId, actorId: ownerId, kind: "link", payload: link,
    });
    assert.equal((await listCanvasEntities(dbServer.db, boardId, viewerId)).length, 2);
    assert.deepEqual((await dbServer.db.one(app.canvasEntities.where({ id: nodeId }))).payload, note);

    await assert.rejects(
      () => updateCanvasEntity(dbServer.db, {
        boardId, actorId: viewerId, id: nodeId, expectedVersion: 1,
        payload: { ...note, label: { markdown: "Viewer tampering" } },
      }),
      CanvasPermissionDenied,
    );
    await assert.rejects(
      () => updateCanvasEntity(dbServer.db, {
        boardId: randomUUID(), actorId: editorId, id: nodeId, expectedVersion: 1, payload: note,
      }),
      CanvasPermissionDenied,
    );
    const updated = await updateCanvasEntity(dbServer.db, {
      boardId, actorId: editorId, id: nodeId, expectedVersion: 1,
      payload: { ...note, label: { markdown: "Edited" } },
    });
    assert.equal(updated.version, 2);
    await assert.rejects(
      () => updateCanvasEntity(dbServer.db, {
        boardId, actorId: editorId, id: nodeId, expectedVersion: 1, payload: note,
      }),
      CanvasConflict,
    );
    await assert.rejects(
      () => deleteCanvasEntity(dbServer.db, { boardId, actorId: viewerId, id: linkId, expectedVersion: 1 }),
      CanvasPermissionDenied,
    );
  } finally {
    await dbServer.close();
  }

  dbServer = await open();
  try {
    const values = await listCanvasEntities(dbServer.db, boardId, ownerId);
    assert.equal(values.length, 2);
    assert.equal(values.find((row) => row.id === nodeId)?.payload.label.markdown, "Edited");
    await deleteCanvasEntity(dbServer.db, { boardId, actorId: ownerId, id: linkId, expectedVersion: 1 });
    assert.equal((await listCanvasEntities(dbServer.db, boardId, ownerId)).length, 1);
    console.log("DIM0_JAZZ_ENTITY_ROUNDTRIP_AUTHZ_RESTART_PASS", boardId);
  } finally {
    await dbServer.close();
    await rm(path, { recursive: true, force: true });
  }
});

test("a board remains readable when its 501st entity commits", async () => {
  const path = await mkdtemp(join(tmpdir(), "dim0-jazz-large-canvas-"));
  const server = await createJazz({ app, permissions: privatePermissions, store: sqlite({path}), authenticate:()=>null }).ready();
  const boardId=randomUUID(), actorId=randomUUID();
  const note=id=>({id,graphUid:boardId,type:"note",version:1,label:{markdown:"Synthetic note"},content:{markdown:"body"},style:{type:"rectangle"},properties:{}});
  try {
    await server.db.insert(app.boards,{title:"Large board",ownerId:actorId},{id:boardId}).wait({tier:"global"});
    const seed=await server.db.serializableTransaction(tx=>{
      for(let i=0;i<500;i++){
        const id=randomUUID();
        tx.insert(app.canvasEntities,{boardId,kind:"node",payload:note(id),version:1,updatedBy:actorId},{id});
      }
    });
    await seed.wait({timeoutMs:10000});
    assert.equal((await listCanvasEntities(server.db,boardId,actorId)).length,500);
    const id=randomUUID();
    await createCanvasEntity(server.db,{boardId,actorId,kind:"node",payload:note(id)});
    const all=await listCanvasEntities(server.db,boardId,actorId);
    assert.equal(all.length,501);
    const first=await listCanvasEntityPage(server.db,boardId,actorId,0,500);
    const second=await listCanvasEntityPage(server.db,boardId,actorId,first.next_offset,500);
    assert.equal(first.next_offset,500);
    assert.equal(second.next_offset,null);
    assert.equal(second.entities.length,1);
    assert.deepEqual([...first.entities,...second.entities].map(e=>e.id).sort(),all.map(e=>e.id).sort());
    await assert.rejects(()=>listCanvasEntityPage(server.db,boardId,randomUUID()),CanvasPermissionDenied);
    const live=await new Promise((resolve,reject)=>{
      let stop=()=>{};
      const timer=setTimeout(()=>{stop();reject(Error("live snapshot timeout"));},10000);
      stop=server.db.subscribe(app.canvasEntities.where({boardId}),{onUpdate:rows=>{if(rows.length!==501)return;clearTimeout(timer);queueMicrotask(stop);resolve(rows.length);},onError:e=>{clearTimeout(timer);reject(e);}});
    });
    assert.equal(live,501);
    await deleteCanvasEntity(server.db,{boardId,actorId,id,expectedVersion:1});
    assert.equal((await listCanvasEntities(server.db,boardId,actorId)).length,500);
  }finally{await server.close();await rm(path,{recursive:true,force:true});}
});

test("ephemeral presence reflects active authorized board layers, leave, expiry and revocation", async () => {
  const path=await mkdtemp(join(tmpdir(),"dim0-presence-"));
  const server=await createJazz({app,permissions:privatePermissions,store:sqlite({path}),authenticate:()=>null}).ready();
  try{
    const db=server.db,owner=randomUUID(),viewer=randomUUID(),board=randomUUID(),other=randomUUID(),folder=randomUUID();
    await db.insert(app.boards,{title:"Presence fixture",ownerId:owner},{id:board}).wait({tier:"global"});
    await db.insert(app.boards,{title:"Other board",ownerId:owner},{id:other}).wait({tier:"global"});
    const member=db.insert(app.boardMembers,{boardId:board,userId:viewer,role:"viewer"});
    await member.wait({tier:"global"});
    await createCanvasFolder(db,board,owner,{id:folder,title:"Folder",x:0,y:0,parent_id:null});
    const service=new CanvasPresence();
    const a={board_id:board,root_id:null,client_id:randomUUID(),cursor:{x:12,y:-20}};
    const b={board_id:board,root_id:null,client_id:randomUUID(),cursor:null};
    const tick=(who,input,time=100)=>service.update(db,who,who,who===owner?"Owner":"Viewer",input,time);
    assert.deepEqual((await tick(owner,a)).peers,[]);
    const peers=(await tick(viewer,b)).peers;
    assert.equal(peers.length,1);assert.equal(peers[0].name,"Owner");assert.deepEqual(peers[0].cursor,a.cursor);
    assert.equal((await tick(owner,a)).peers[0].name,"Viewer");
    assert.deepEqual((await tick(viewer,{...b,root_id:folder})).peers,[]);
    assert.deepEqual((await tick(owner,a)).peers,[]);
    await assert.rejects(()=>tick(viewer,{...b,board_id:other}),CanvasPermissionDenied);
    await tick(viewer,b);
    await tick(viewer,{...b,leave:true});
    assert.deepEqual((await tick(owner,a)).peers,[]);
    await tick(viewer,b);
    assert.deepEqual((await tick(owner,a,13000)).peers,[]);
    await tick(viewer,b,13001);
    await db.delete(app.boardMembers,member.value.id).wait({tier:"global"});
    assert.deepEqual((await tick(owner,a,13002)).peers,[]);
    await assert.rejects(()=>tick(viewer,b,13003),CanvasPermissionDenied);
    console.log("JAZZ_PRESENCE_AUTH_LAYER_TTL_PASS");
  }finally{await server.close();await rm(path,{recursive:true,force:true})}
});
