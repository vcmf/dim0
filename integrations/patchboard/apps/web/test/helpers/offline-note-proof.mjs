import assert from "node:assert/strict";
import {join} from "node:path";
import {expect} from "@playwright/test";


/** Verify offline note body journaling through native UI and independent OAuth MCP. */
export async function runOfflineNoteProof({owner,board,origin,api,authorize,connect,success,save,evidence,restartOwner}) {
  const page=owner.page,boardUrl=origin+"/boards/"+board,options={timeout:30000};
  const title="Offline journal note",initialBody="Initial ordinary Markdown body";
  const editedBody="Offline edit survives navigation and browser restart";
  const requestTrace=[];
  let noteId,baseline,committed,stage="create note";
  page.on("request",request=>{
    const url=new URL(request.url());
    if(["/patchboard-private/api/canvas/patch","/patchboard-private/api/canvas/update"].includes(url.pathname))
      requestTrace.push({url:url.pathname,method:request.method(),body:request.postDataJSON()});
  });
  const readNative=async(target=owner.page)=>{
    const result=await api(target,"canvas?board_id="+board);
    assert.equal(result.status,200);
    return result.body.entities.find(entity=>entity.id===noteId);
  };
  const readJournal=async(target,entityId)=>target.evaluate(async({boardId,accountId,entityId})=>{
    const db=await new Promise((resolve,reject)=>{
      const request=indexedDB.open("dim0");request.onerror=()=>reject(request.error);request.onsuccess=()=>resolve(request.result);
    });
    try{
      const rows=await new Promise((resolve,reject)=>{
        const tx=db.transaction("jazz_note_outbox","readonly");
        const request=tx.objectStore("jazz_note_outbox").index("by-account-board")
          .getAll(IDBKeyRange.only(JSON.stringify([accountId,boardId])));
        request.onsuccess=()=>resolve(request.result.filter(row=>row.entityId===entityId));
        request.onerror=()=>reject(request.error);
      });
      return rows.sort((a,b)=>a.expectedVersion-b.expectedVersion);
    }finally{db.close();}
  },{boardId:board,accountId:owner.identity.accountId,entityId});
  let mcp;
  try{
    stage="create an ordinary note through the native canvas";
    await page.goto(boardUrl);
    await expect(page.getByRole("button",{name:"Note",exact:true})).toBeVisible(options);
    await page.getByRole("button",{name:"Note",exact:true}).click();
    const createdResponse=page.waitForResponse(response=>response.url().endsWith("/canvas/create")&&response.request().method()==="POST");
    await page.mouse.move(580,310);await page.mouse.down();await page.mouse.move(920,540,{steps:10});await page.mouse.up();
    const created=await createdResponse;assert.equal(created.status(),201);
    const entity=await created.json();noteId=entity.id;
    const titleButton=page.getByRole("button",{name:"Untitled",exact:true});
    await expect(titleButton).toBeVisible(options);
    await titleButton.click();
    const titleInput=page.getByPlaceholder("Untitled",{exact:true});
    await titleInput.fill(title);await titleInput.press("Enter");
    await expect.poll(async()=>(await readNative())?.payload.label?.markdown,options).toBe(title);
    await page.getByTitle("Double-click to edit",{exact:true}).dblclick();
    const editor=page.locator(".ProseMirror[contenteditable=true]");
    await editor.fill(initialBody);await editor.press("Escape");
    await expect.poll(async()=>(await readNative())?.payload.content?.markdown,options).toBe(initialBody);
    baseline=await readNative();
    assert.equal(baseline.updatedBy,owner.identity.accountId);
    const grant=await authorize(owner,board,"board:read board:write","Offline note MCP client");
    mcp=await connect(grant);
    const getEntity=async()=>success(await mcp.callTool({name:"get_canvas_entity",arguments:{board_id:board,entity_id:noteId}}));
    const mcpBaseline=await getEntity();
    assert.equal(mcpBaseline.id,noteId);assert.equal(mcpBaseline.version,baseline.version);
    assert.equal(mcpBaseline.payload.content.markdown,initialBody);
    assert.equal(mcpBaseline.updatedBy,baseline.updatedBy);

    await page.goto(boardUrl);
    await expect(page.getByRole("button",{name:title,exact:true})).toBeVisible(options);
    await page.getByTitle("Double-click to edit",{exact:true}).dblclick();
    await expect(page.locator(".ProseMirror[contenteditable=true]")).toBeVisible(options);
    stage="editing browser offline; immediately navigate away";
    await page.context().setOffline(true);
    await page.locator(".ProseMirror[contenteditable=true]").fill(editedBody);
    await page.locator(".ProseMirror[contenteditable=true]").press("Escape");
    await page.evaluate(()=>{
      window.history.pushState({},"","/boards");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    await expect.poll(()=>page.url(),options).toBe(origin+"/boards");
    await page.waitForTimeout(100);
    const durableRows=await readJournal(page,noteId);
    assert.equal(durableRows.length,1,"Offline edit was not durable before SPA unmount");
    assert.equal(durableRows[0].expectedVersion,baseline.version);
    assert.equal(durableRows[0].requestId.length>0,true);
    assert.equal(durableRows[0].patch.content_markdown,editedBody);
    await expect.poll(async()=>{
      const current=await getEntity();return current.version===baseline.version&&current.payload.content.markdown===initialBody;
    },{timeout:10000}).toBe(true);
    await page.context().setOffline(false);

    stage="restart the editing browser with the same profile";
    const reopened=await restartOwner(owner);
    const reopenedTrace=[];
    reopened.on("request",request=>{
      if(new URL(request.url()).pathname==="/patchboard-private/api/canvas/patch")
        reopenedTrace.push(request.postDataJSON());
    });
    let releaseFirstPatch;
    const patchGate=new Promise(resolve=>{releaseFirstPatch=resolve;});
    let droppedReply;
    const firstPatch=new Promise((resolve,reject)=>{
      reopened.route("**/patchboard-private/api/canvas/patch",async route=>{
        try{
          const request=route.request().postDataJSON();
          await patchGate;
          const response=await route.fetch();
          assert.equal(response.status(),200);
          const body=await response.json();
          assert.equal(body.replayed,false);
          droppedReply={request,version:body.version};
          await route.abort("failed");
          resolve(droppedReply);
        }catch(error){reject(error);await route.abort("failed").catch(()=>{});}
      },{times:1});
    });
    await reopened.goto(boardUrl);
    await expect(reopened.getByRole("button",{name:title,exact:true})).toBeVisible(options);
    const restoredText=await reopened.locator(".ProseMirror").innerText().catch(()=>"");
    const restoredJournal=await readJournal(reopened,noteId);
    assert.deepEqual(restoredJournal,durableRows,"Same-profile restart changed the durable request");
    console.log("OFFLINE_NOTE_RESTART_STATE",JSON.stringify({restoredText,restoredJournal,expected:editedBody}));
    await expect(reopened.locator(".ProseMirror").getByText(editedBody,{exact:true})).toBeVisible(options);
    const restoredBeforeCommit=await getEntity();
    assert.equal(restoredBeforeCommit.version,baseline.version);
    assert.equal(restoredBeforeCommit.payload.content.markdown,initialBody);
    const draftPresent=restoredJournal.length;
    releaseFirstPatch();
    const attempted=await firstPatch;
    await expect.poll(()=>reopenedTrace.length,{timeout:30000,intervals:[300,500,1000]}).toBeGreaterThanOrEqual(2);
    assert.deepEqual(reopenedTrace[0],reopenedTrace[1],"Retry did not reuse the original request body");
    await expect.poll(async()=>{
      const entity=await getEntity();
      return entity.payload.content.markdown===editedBody&&entity.version===baseline.version+1;
    },{timeout:30000,intervals:[300,500,1000]}).toBe(true);
    committed=await getEntity();
    assert.equal(committed.id,noteId);
    assert.equal(committed.payload.content.markdown,editedBody);
    assert.equal(committed.version,baseline.version+1);
    assert.equal(committed.updatedBy,owner.identity.accountId);
    assert.deepEqual(reopenedTrace[0],reopenedTrace[1]);
    assert.deepEqual(attempted.request.field_patch,{content_markdown:editedBody});
    assert.ok(attempted.version===baseline.version+1);

    stage="MCP replay and final native readback";
    await expect.poll(async()=>{
      const result=await readNative();return result?.version===baseline.version+1&&result?.payload.content?.markdown===editedBody;
    },{timeout:30000}).toBe(true);
    const replayed=await getEntity();
    assert.equal(replayed.version,baseline.version+1);
    assert.equal(replayed.payload.content.markdown,editedBody);
    assert.equal(replayed.updatedBy,owner.identity.accountId);
    assert.equal((await api(reopened,"canvas?board_id="+board)).body.entities.find(e=>e.id===noteId).version,baseline.version+1);
    const pendingCount=await reopened.evaluate(async({boardId,accountId,entityId})=>{
      const db=await new Promise((resolve,reject)=>{
        const request=indexedDB.open("dim0");request.onerror=()=>reject(request.error);request.onsuccess=()=>resolve(request.result);
      });
      try{
        const rows=await new Promise((resolve,reject)=>{
          const tx=db.transaction("jazz_note_outbox","readonly");
          const request=tx.objectStore("jazz_note_outbox").index("by-account-board")
            .getAll(IDBKeyRange.only(JSON.stringify([accountId,boardId])));
          request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
        });
        return rows.filter(row=>row.entityId===entityId).length;
      }finally{db.close();}
    },{boardId:board,accountId:owner.identity.accountId,entityId:noteId});
    assert.equal(pendingCount,0,"Confirmed Jazz receipt did not clear the local journal");
    await reopened.screenshot({path:join(evidence,"offline-note-recovered.png"),animations:"disabled"});
    await save("offline-note-result",{
      boardId:board,noteId,bodyBefore:initialBody,bodyAfter:editedBody,versionBefore:baseline.version,
      versionAfter:committed.version,writerBefore:baseline.updatedBy,writerAfter:committed.updatedBy,
      requestId:attempted.request.request_id,requestPayload:attempted.request,serverCommittedBeforeDroppedResponse:attempted.version,
      replayedVersion:replayed.version,exactlyOneVersionIncrement:committed.version===baseline.version+1,
      sequenceLabel:"offline edit, online same-profile restart",durableBeforeUnmount:draftPresent===1,
      sameProfileRestart:true,independentMcpRead:true,pendingCountAfterReceipt:pendingCount,
    });
    console.log("JAZZ_OFFLINE_NOTE_RESTART_PASS",JSON.stringify({boardId:board,noteId,versionBefore:baseline.version,versionAfter:committed.version,writer:committed.updatedBy,requestId:attempted.request.request_id,replayedVersion:replayed.version,durableBeforeUnmount:draftPresent}));
  }finally{
    await mcp?.close().catch(()=>{});
    await save("offline-note-trace",{stage,boardId:board,noteId,baseline,committed,requestTrace});
  }
}
