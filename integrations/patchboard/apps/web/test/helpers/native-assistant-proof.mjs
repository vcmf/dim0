import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { expect } from "@playwright/test"


/** Run the shipped composer and browser agent. Only the provider transport is scripted. */
export async function nativeAssistantProof({ board, owner, viewer, origin, authorize, connect, success, api, importedLegacyId }) {
  const page = owner.page
  const client = await connect(await authorize(owner, board, "board:read board:write", "Assistant parity rehearsal"))
  const call = (name, args) => client.callTool({name, arguments:{board_id:board, ...args}}).then(success)
  const externalTools = new Set((await client.listTools()).tools.map(t => t.name))
  const id = randomUUID()
  const request = randomUUID()
  const applet = randomUUID()
  const steps = [
    ["list_canvas_entities", {}], ["write_note", {id,title:"Sprint proof",markdown:"Paired test",note_type:"ellipse",x:20,y:90}],
    ["get_canvas_entity", {entity_id:id}],
    ["edit_note", {entity_id:id,expected_version:1,request_id:request,title:"Renamed from chat"}],
    ["get_applet_state", {note_id:applet}],
    ["update_applet_state", {note_id:applet,expected_version:0,value:{count:7}}],
    ["search_notes",{query:"paired test"}],
  ]
  const peers = {create_answer_diagram:"create_answer_diagram",write_canvas_artifact:"write_canvas_artifact",format_canvas_entity:"format_canvas_entity",doc_search:"doc_search",write_document:"write_document",learn_generate_applet:"learn_generate_applet",learn_generate_diagram:"learn_generate_diagram",arrange_notes:"arrange_notes",group_canvas_entities:"group_canvas_entities",link_notes:"link_notes",delete_canvas_entity:"delete_canvas_entity",move_canvas_entities:"move_canvas_entities",create_folder:"create_folder",navigate:"navigate",search_notes:"search_notes",get_applet_state:"get_applet_state",update_applet_state:"update_applet_state",list_canvas_entities:"list_canvas_entities",get_canvas_entity:"get_canvas_entity",write_note:"write_note",edit_note:"patch_canvas_entity"}
  // Check BOTH discovered inventories. Explicitly track legacy/raw operations;
  // an unexpected new MCP tool must acquire a native peer or a reviewed boundary.
  const mappedContextMcp = ["list_boards"]
  const unpairedMcp = ["create_canvas_entity","create_note","read_board","update_canvas_entity"]
  for (const name of mappedContextMcp) assert.ok(externalTools.has(name), name)
  assert.deepEqual([...externalTools].filter(name=>!Object.values(peers).includes(name)&&!mappedContextMcp.includes(name)).sort(),unpairedMcp)
  console.log("NATIVE_REVERSE_INVENTORY",JSON.stringify({paired:Object.keys(peers).length,mappedContextMcp,unpairedMcp}))
  const descriptor=await client.callTool({name:"list_boards",arguments:{}}).then(success)
  assert.deepEqual(descriptor,{boards:[{board_id:board,title:"Persistent catalog rehearsal"}],truncated:false})
  let turn = 0
  await page.route("https://api.openai.com/v1/chat/completions", async route => {
    const body = route.request().postDataJSON()
    assert.deepEqual(body.tools.map(t => t.function.name).sort(), Object.keys(peers).sort())
    if(turn===0)assert.ok(body.messages.at(-1).content.includes('"board_title":"'+descriptor.boards[0].title+'"'))
    for (const peer of Object.values(peers)) assert.ok(externalTools.has(peer), peer)
    if(importedLegacyId&&turn>=8){
      let delta;
      if(turn===8){
        delta={tool_calls:[{index:0,id:"legacy-read",type:"function",function:{name:"get_canvas_entity",arguments:JSON.stringify({entity_id:importedLegacyId})}}]};
      }else if(turn===9){
        const result=JSON.parse(body.messages.at(-1).content);
        assert.equal(result.id,importedLegacyId);assert.equal(result.version,1);
        assert.equal(result.payload.content.markdown,"Legacy MCP note");
        assert.deepEqual(result,await call("get_canvas_entity",{entity_id:importedLegacyId}));
        delta={content:"Legacy note readback complete."};
      }else throw new Error("Unexpected legacy readback turn");
      turn++;
      await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"});
      return;
    }
    if (turn > 0) {
      const result = JSON.parse(body.messages.at(-1).content)
      assert.ok(!result.error, JSON.stringify(result))
      if (turn === 1) assert.deepEqual(result, await call("list_canvas_entities",{}))
      if (turn === 2) {
        assert.equal(result.payload.style.type, "ellipse")
        assert.equal(result.version, 1)
        assert.deepEqual(result, await call("get_canvas_entity",{entity_id:id}))
      }
      if (turn === 7) {
        const external = await call("search_notes",{query:"paired test"})
        assert.deepEqual(result,external)
        assert.deepEqual(result.matches.map(hit => hit.id),[id])
      }
    }
    if (turn === 4) {
      const note = await call("get_canvas_entity",{entity_id:id})
      await call("create_canvas_entity",{kind:"node",payload:{...note.payload,id:applet,version:1,
        style:{...note.payload.style,type:"applet"},content:{markdown:"<Widget />"}}})
    }
    const step = steps[turn++]
    const delta = step ? {tool_calls:[{index:0,id:"call-"+turn,type:"function",
      function:{name:step[0],arguments:JSON.stringify(step[1])}}]} : {content:"Paired operation complete."}
    await route.fulfill({contentType:"text/event-stream",body:
      "data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.goto(origin+"/boards/"+board)
  await page.getByRole("button",{name:"Model settings",exact:true}).click()
  await page.getByLabel("Model ID",{exact:true}).fill("fixture-model")
  await page.getByLabel("Provider API key").fill("synthetic-test-key")
  await page.getByRole("button",{name:"Done",exact:true}).click()
  await page.getByLabel("Ask this board").fill("Create a note and rename it")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Paired operation complete.",{timeout:30000})
  await expect(page.locator("[data-assistant-answer]")).toBeVisible()
  await expect(page.locator('[data-coachmark="ai-island"] textarea')).toBeVisible()
  await page.locator("[data-assistant-answer]").getByRole("button",{name:"Dismiss",exact:true}).click()
  await expect(page.locator("[data-assistant-answer]")).toHaveCount(0)
  await page.locator('[data-coachmark="ai-island"]').getByRole("button",{name:"Open full chat",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Paired operation complete.")
  console.log("NATIVE_ORIGINAL_ASSISTANT_UI_PASS")
  assert.equal(turn,8)
  if(importedLegacyId){
    await page.getByLabel("Ask this board").fill("Read the migrated legacy note")
    await page.getByRole("button",{name:"Send",exact:true}).click()
    await expect(page.getByRole("log")).toContainText("Legacy note readback complete.",{timeout:30000})
    assert.equal(turn,10)
  }
  const state = await call("get_applet_state",{note_id:applet})
  assert.deepEqual(state.value,{count:7})
  assert.equal(state.version,1)
  const stale = await client.callTool({name:"update_applet_state",arguments:{
    board_id:board,note_id:applet,expected_version:0,value:{count:99},
  }})
  assert.equal(stale.isError,true)
  assert.match(stale.content[0].text,/VERSION_CONFLICT/)
  const after = await call("get_applet_state",{note_id:applet})
  assert.deepEqual(after,state)
  assert.equal((await call("get_canvas_entity",{entity_id:applet})).version,1)
  const record = await call("get_canvas_entity",{entity_id:id})
  assert.equal(record.version,2)
  assert.equal(record.updatedBy,owner.identity.accountId)
  assert.equal(record.payload.label.markdown,"Renamed from chat")
  assert.equal(record.payload.content.markdown,"Paired test")
  // A separate real collaborator observes the body on a sheet before and after each adapter writes.
  const sheet = randomUUID()
  const sheetRecord = await call("write_note",{id:sheet,note_type:"sheet",
    title:"Body parity note",markdown:"Original body",x:420,y:90})
  assert.equal(sheetRecord.version,1)
  assert.equal(sheetRecord.payload.style.type,"sheet")
  assert.equal(sheetRecord.payload.minWidth,440)
  const duplicate = await client.callTool({name:"write_note",arguments:{
    board_id:board,id:sheet,note_type:"sheet",title:"Duplicate",markdown:"Conflict",x:420,y:90,
  }})
  assert.equal(duplicate.isError,true)
  assert.match(duplicate.content[0].text,/VERSION_CONFLICT/)
  const before = await call("get_canvas_entity",{entity_id:sheet})
  const invite = await api(page,"invite",{board_id:board,role:"viewer"})
  assert.equal(invite.status,201)
  const joined = await api(viewer.page,"join",{board_id:board,token:new URL(invite.body.invite_url).searchParams.get("invite")})
  assert.equal(joined.status,200)
  await viewer.page.goto(origin+"/boards/"+board)
  const visibleBody = async text => {
    await expect(viewer.page.getByRole("button",{name:"Body parity note",exact:true})).toBeVisible({timeout:30000})
    await expect(viewer.page.locator(".ProseMirror").getByText(text,{exact:true})).toBeVisible({timeout:30000})
  }
  await visibleBody("Original body")
  await page.bringToFront()
  const bodyRequest = randomUUID()
  const fromChat = "Body edited by native assistant"
  let bodyTurn = 0, chatReceipt
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model = route.request().postDataJSON()
    assert.deepEqual(model.tools.map(t=>t.function.name).sort(),Object.keys(peers).sort())
    let delta
    if(bodyTurn++===0){
      delta={tool_calls:[{index:0,id:"read-sheet",type:"function",function:{name:"get_canvas_entity",arguments:JSON.stringify({entity_id:sheet})}}]}
    }else if(bodyTurn===2){
      assert.deepEqual(JSON.parse(model.messages.at(-1).content),sheetRecord)
      delta={tool_calls:[{index:0,id:"body-1",type:"function",function:{name:"edit_note",arguments:JSON.stringify({
        entity_id:sheet,expected_version:1,request_id:bodyRequest,markdown:fromChat,
      })}}]}
    }else{
      chatReceipt=JSON.parse(model.messages.at(-1).content)
      assert.equal(chatReceipt.version,2)
      assert.equal(chatReceipt.payload.content.markdown,fromChat)
      delta={content:"Note body changed."}
    }
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.getByLabel("Ask this board").fill("Update the body of Body parity note")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Note body changed.",{timeout:30000})
  assert.equal(bodyTurn,3)
  console.log("NATIVE_TYPED_NOTE_CREATE_PARITY_PASS",JSON.stringify({native:"ellipse",mcp:"sheet",sameCommittedRecords:true,duplicateDenied:true}))
  const chatState = await call("get_canvas_entity",{entity_id:sheet})
  assert.deepEqual(chatState.payload,{...before.payload,version:2,content:{markdown:fromChat}})
  assert.equal(chatState.updatedBy,owner.identity.accountId)
  await visibleBody(fromChat)
  const replay=await call("patch_canvas_entity",{entity_id:sheet,expected_version:1,request_id:bodyRequest,field_patch:{content_markdown:fromChat}})
  assert.equal(replay.replayed,true)
  assert.equal(replay.receiptId,chatReceipt.receiptId)
  const staleBody=await client.callTool({name:"patch_canvas_entity",arguments:{
    board_id:board,entity_id:sheet,expected_version:1,request_id:randomUUID(),field_patch:{content_markdown:"Stale body"},
  }})
  assert.equal(staleBody.isError,true)
  assert.match(staleBody.content[0].text,/VERSION_CONFLICT/)
  const fromMcp="Body edited by external MCP"
  const committed=await call("patch_canvas_entity",{entity_id:sheet,expected_version:2,request_id:randomUUID(),field_patch:{content_markdown:fromMcp}})
  assert.equal(committed.version,3)
  assert.deepEqual(committed.payload,{...before.payload,version:3,content:{markdown:fromMcp}})
  await visibleBody(fromMcp)
  await viewer.page.reload()
  await visibleBody(fromMcp)
  const viewerRead=await api(viewer.page,"canvas/entity?board_id="+board+"&entity_id="+sheet)
  assert.equal(viewerRead.status,200)
  assert.deepEqual(viewerRead.body,await call("get_canvas_entity",{entity_id:sheet}))
  assert.equal(viewerRead.body.version,3)
  console.log("NATIVE_NOTE_BODY_PARITY_PASS",JSON.stringify({nativeVersion:2,mcpVersion:3,collaboratorReload:true,replayed:true,staleDenied:true}))
  const outer = randomUUID(), inner = randomUUID(), nested = randomUUID()
  const folderSteps = [
    ["create_folder",{id:outer,title:"Parity outer",x:20,y:600,parent_id:null}],
    ["navigate",{target:outer}],
    ["write_note",{id:nested,title:"Nested parity sheet",markdown:"Nested via native chat",note_type:"sheet",x:50,y:80}],
    ["navigate",{target:inner}],
    ["navigate",{target:"up"}],
  ]
  let folderTurn = 0, nestedRecord
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model = route.request().postDataJSON()
    assert.deepEqual(model.tools.map(t=>t.function.name).sort(),Object.keys(peers).sort())
    if(folderTurn>0){
      const result=JSON.parse(model.messages.at(-1).content)
      assert.ok(!result.error,JSON.stringify(result))
      if(folderTurn===1){
        assert.deepEqual(result,await call("get_canvas_entity",{entity_id:outer}))
        assert.equal(result.payload.style.type,"folder")
      }
      if(folderTurn===2)assert.deepEqual(result,await call("navigate",{target:outer}))
      if(folderTurn===3){
        nestedRecord=result
        assert.equal(result.payload.parentId,outer)
        assert.deepEqual(result,await call("get_canvas_entity",{entity_id:nested}))
        const created=await call("create_folder",{id:inner,title:"Parity inner",x:600,y:80,parent_id:outer})
        assert.equal(created.payload.parentId,outer)
      }
      if(folderTurn===4){
        assert.deepEqual(result,await call("navigate",{target:inner}))
        assert.equal(result.parent_id,outer)
        assert.equal(result.breadcrumb.length,2)
      }
      if(folderTurn===5){
        assert.deepEqual(result,await call("navigate",{target:"up",current_folder:inner}))
        assert.equal(result.folder_id,outer)
        assert.deepEqual(result.children.map(c=>c.id).sort(),[inner,nested].sort())
      }
    }
    const step=folderSteps[folderTurn++]
    const delta=step ? {tool_calls:[{index:0,id:"folder-"+folderTurn,type:"function",
      function:{name:step[0],arguments:JSON.stringify(step[1])}}]} : {content:"Folder parity complete."}
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.getByLabel("Ask this board").fill("Create a folder and write inside it, then navigate into its nested folder and back")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Folder parity complete.",{timeout:30000})
  assert.equal(folderTurn,6)
  const tooDeep=await client.callTool({name:"create_folder",arguments:{
    board_id:board,id:randomUUID(),title:"Too deep",x:0,y:0,parent_id:inner,
  }})
  assert.equal(tooDeep.isError,true)
  assert.match(tooDeep.content[0].text,/INVALID_ENTITY/)
  await viewer.page.goto(origin+"/boards/"+board+"?root_id="+outer)
  await expect(viewer.page.getByRole("button",{name:"Nested parity sheet",exact:true})).toBeVisible({timeout:30000})
  await expect(viewer.page.locator(".ProseMirror").getByText("Nested via native chat",{exact:true})).toBeVisible({timeout:30000})
  await viewer.page.reload()
  const nestedRead=await api(viewer.page,"canvas/entity?board_id="+board+"&entity_id="+nested)
  assert.equal(nestedRead.status,200)
  assert.deepEqual(nestedRead.body,nestedRecord)
  console.log("NATIVE_FOLDER_PARITY_PASS",JSON.stringify({nativeFolder:true,mcpNestedFolder:true,navigateUp:true,childVersion:1,viewerReload:true,depthDenied:true}))
  const moveCommand={entities:[{entity_id:nested,expected_version:1}],parent_id:inner,request_id:randomUUID()}
  let moveTurn=0, externalMoved
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model=route.request().postDataJSON()
    assert.deepEqual(model.tools.map(t=>t.function.name).sort(),Object.keys(peers).sort())
    let delta
    if(moveTurn++===0){
      delta={tool_calls:[{index:0,id:"move-1",type:"function",function:{name:"move_canvas_entities",arguments:JSON.stringify(moveCommand)}}]}
    }else if(moveTurn===2){
      const receipt=JSON.parse(model.messages.at(-1).content)
      assert.equal(receipt.replayed,false)
      assert.deepEqual(receipt.entities,[{id:nested,version:2,updatedBy:owner.identity.accountId,parent_id:inner}])
      const moved=await call("get_canvas_entity",{entity_id:nested})
      assert.deepEqual(moved.payload,{...nestedRecord.payload,version:2,parentId:inner})
      assert.deepEqual(await call("move_canvas_entities",moveCommand),{...receipt,replayed:true})
      const rejected=await client.callTool({name:"move_canvas_entities",arguments:{board_id:board,...moveCommand,request_id:randomUUID()}})
      assert.equal(rejected.isError,true)
      assert.match(rejected.content[0].text,/VERSION_CONFLICT/)
      await viewer.page.goto(origin+"/boards/"+board+"?root_id="+inner)
      await expect(viewer.page.getByRole("button",{name:"Nested parity sheet",exact:true})).toBeVisible({timeout:30000})
      await call("move_canvas_entities",{entities:[{entity_id:nested,expected_version:2}],parent_id:outer,request_id:randomUUID()})
      externalMoved=await call("get_canvas_entity",{entity_id:nested})
      assert.deepEqual(externalMoved.payload,{...nestedRecord.payload,version:3,parentId:outer})
      delta={tool_calls:[{index:0,id:"move-read",type:"function",function:{name:"get_canvas_entity",arguments:JSON.stringify({entity_id:nested})}}]}
    }else{
      assert.deepEqual(JSON.parse(model.messages.at(-1).content),externalMoved)
      delta={content:"Move parity complete."}
    }
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.getByLabel("Ask this board").fill("Move the nested note to the inner folder")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Move parity complete.",{timeout:30000})
  assert.equal(moveTurn,3)
  await viewer.page.goto(origin+"/boards/"+board+"?root_id="+outer)
  await viewer.page.reload()
  await expect(viewer.page.getByRole("button",{name:"Nested parity sheet",exact:true})).toBeVisible({timeout:30000})
  await expect(viewer.page.locator(".ProseMirror").getByText("Nested via native chat",{exact:true})).toBeVisible({timeout:30000})
  const movedRead=await api(viewer.page,"canvas/entity?board_id="+board+"&entity_id="+nested)
  assert.equal(movedRead.status,200)
  assert.deepEqual(movedRead.body,externalMoved)
  console.log("NATIVE_REPARENT_PARITY_PASS",JSON.stringify({nativeVersion:2,mcpVersion:3,viewerReload:true,replayed:true,staleDenied:true}))
  const folderBefore=await call("get_canvas_entity",{entity_id:outer})
  const blockedDelete=await client.callTool({name:"delete_canvas_entity",arguments:{board_id:board,entity_id:outer,expected_version:1}})
  assert.equal(blockedDelete.isError,true)
  assert.equal(blockedDelete.content[0].text,"FOLDER_NOT_EMPTY")
  const rawMove=await client.callTool({name:"update_canvas_entity",arguments:{board_id:board,entity_id:nested,expected_version:3,payload:{...externalMoved.payload,parentId:inner}}})
  assert.equal(rawMove.isError,true)
  assert.equal(rawMove.content[0].text,"USE_MOVE_CANVAS_ENTITIES")
  let deleteTurn=0
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model=route.request().postDataJSON()
    assert.deepEqual(model.tools.map(t=>t.function.name).sort(),Object.keys(peers).sort())
    let delta
    if(deleteTurn++===0){
      delta={tool_calls:[{index:0,id:"delete-nonempty",type:"function",function:{name:"delete_canvas_entity",arguments:JSON.stringify({entity_id:outer,expected_version:1})}}]}
    }else if(deleteTurn===2){
      const result=JSON.parse(model.messages.at(-1).content)
      assert.equal(result.ok,false)
      assert.match(result.message,/FOLDER_NOT_EMPTY/)
      assert.deepEqual(await call("get_canvas_entity",{entity_id:outer}),folderBefore)
      assert.deepEqual(await call("get_canvas_entity",{entity_id:nested}),externalMoved)
      delta={tool_calls:[{index:0,id:"delete-empty",type:"function",function:{name:"delete_canvas_entity",arguments:JSON.stringify({entity_id:inner,expected_version:1})}}]}
    }else{
      assert.deepEqual(JSON.parse(model.messages.at(-1).content),{id:inner,deleted:true})
      const read=await api(viewer.page,"canvas/entity?board_id="+board+"&entity_id="+inner)
      assert.equal(read.status,200)
      assert.equal(read.body,null)
      delta={content:"Folder deletion parity complete."}
    }
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.getByLabel("Ask this board").fill("Try deleting the nonempty folder, then delete only the empty inner folder")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  for(let n=0;n<2;n++){
    await expect(page.getByRole("alertdialog")).toBeVisible({timeout:30000})
    await page.getByRole("button",{name:"Allow once",exact:true}).click()
  }
  await expect(page.getByRole("log")).toContainText("Folder deletion parity complete.",{timeout:30000})
  assert.equal(deleteTurn,3)
  assert.deepEqual(await call("get_canvas_entity",{entity_id:nested}),externalMoved)
  console.log("NATIVE_HIERARCHY_INTEGRITY_PASS",JSON.stringify({nonemptyDeniedBoth:true,rawParentDenied:true,emptyDelete:true,childPreserved:true}))
  const forwardLink=randomUUID(), reverseLink=randomUUID()
  const linkInput={id:forwardLink,source_id:id,target_id:sheet,label:"Dependency",path_style:"straight"}
  let linkTurn=0, reverseRecord
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model=route.request().postDataJSON()
    assert.deepEqual(model.tools.map(t=>t.function.name).sort(),Object.keys(peers).sort())
    let delta
    if(linkTurn++===0){
      delta={tool_calls:[{index:0,id:"link-1",type:"function",function:{name:"link_notes",arguments:JSON.stringify(linkInput)}}]}
    }else if(linkTurn===2){
      const linked=JSON.parse(model.messages.at(-1).content)
      assert.equal(linked.version,1)
      assert.equal(linked.payload.source,id)
      assert.equal(linked.payload.target,sheet)
      assert.equal(linked.payload.style.pathStyle,"straight")
      assert.equal(linked.payload.label.markdown,"Dependency")
      assert.deepEqual(linked,await call("get_canvas_entity",{entity_id:forwardLink}))
      reverseRecord=await call("link_notes",{id:reverseLink,source_id:sheet,target_id:id,label:"Reverse",target_arrowhead:"barb"})
      delta={tool_calls:[{index:0,id:"link-read",type:"function",function:{name:"get_canvas_entity",arguments:JSON.stringify({entity_id:reverseLink})}}]}
    }else{
      assert.deepEqual(JSON.parse(model.messages.at(-1).content),reverseRecord)
      delta={content:"Connection parity complete."}
    }
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.getByLabel("Ask this board").fill("Connect these two existing root notes")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Connection parity complete.",{timeout:30000})
  assert.equal(linkTurn,3)
  const badLink=await client.callTool({name:"link_notes",arguments:{board_id:board,id:randomUUID(),source_id:nested,target_id:sheet}})
  assert.equal(badLink.isError,true)
  assert.match(badLink.content[0].text,/INVALID_ENTITY/)
  const linkedDelete=await client.callTool({name:"delete_canvas_entity",arguments:{board_id:board,entity_id:id,expected_version:2}})
  assert.equal(linkedDelete.isError,true)
  assert.equal(linkedDelete.content[0].text,"ENTITY_HAS_LINKS")
  await viewer.page.goto(origin+"/boards/"+board)
  await viewer.page.reload()
  const linkRead=await api(viewer.page,"canvas/entity?board_id="+board+"&entity_id="+reverseLink)
  assert.equal(linkRead.status,200)
  assert.deepEqual(linkRead.body,reverseRecord)
  console.log("NATIVE_LINK_PARITY_PASS",JSON.stringify({nativeVersion:1,mcpVersion:1,sameRecords:true,viewerReload:true,crossLayerDenied:true,linkedDeleteDenied:true}))
  const group_id=randomUUID()
  const groupedInput={entities:[{entity_id:forwardLink,expected_version:1},{entity_id:reverseLink,expected_version:1}],mode:"group",group_id,request_id:randomUUID()}
  const forwardBefore=await call("get_canvas_entity",{entity_id:forwardLink})
  let groupTurn=0, ungrouped
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model=route.request().postDataJSON()
    assert.deepEqual(model.tools.map(t=>t.function.name).sort(),Object.keys(peers).sort())
    let delta
    if(groupTurn++===0){
      delta={tool_calls:[{index:0,id:"group-1",type:"function",function:{name:"group_canvas_entities",arguments:JSON.stringify(groupedInput)}}]}
    }else if(groupTurn===2){
      const receipt=JSON.parse(model.messages.at(-1).content)
      assert.equal(receipt.replayed,false)
      assert.equal(receipt.entities.length,2)
      assert.ok(receipt.entities.every(e=>e.version===2&&e.group_ids[0]===group_id))
      const read=await call("get_canvas_entity",{entity_id:forwardLink})
      assert.deepEqual(read.payload,{...forwardBefore.payload,version:2,style:{...forwardBefore.payload.style,groupIds:[group_id]}})
      assert.deepEqual(await call("group_canvas_entities",groupedInput),{...receipt,replayed:true})
      const stale=await client.callTool({name:"group_canvas_entities",arguments:{board_id:board,...groupedInput,request_id:randomUUID()}})
      assert.equal(stale.isError,true)
      assert.match(stale.content[0].text,/VERSION_CONFLICT/)
      await call("group_canvas_entities",{...groupedInput,mode:"ungroup",entities:groupedInput.entities.map(e=>({...e,expected_version:2})),request_id:randomUUID()})
      ungrouped=await call("get_canvas_entity",{entity_id:reverseLink})
      assert.deepEqual(ungrouped.payload,{...reverseRecord.payload,version:3})
      delta={tool_calls:[{index:0,id:"group-read",type:"function",function:{name:"get_canvas_entity",arguments:JSON.stringify({entity_id:reverseLink})}}]}
    }else{
      assert.deepEqual(JSON.parse(model.messages.at(-1).content),ungrouped)
      delta={content:"Grouping parity complete."}
    }
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.getByLabel("Ask this board").fill("Group the two connections")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Grouping parity complete.",{timeout:30000})
  assert.equal(groupTurn,3)
  await viewer.page.reload()
  const groupRead=await api(viewer.page,"canvas/entity?board_id="+board+"&entity_id="+reverseLink)
  assert.equal(groupRead.status,200)
  assert.deepEqual(groupRead.body,ungrouped)
  console.log("NATIVE_GROUP_PARITY_PASS",JSON.stringify({nativeVersion:2,mcpVersion:3,viewerReload:true,replayed:true,staleDenied:true}))
  const typedAppletId=randomUUID()
  const appletInitial='<Widget state={{ count: 0 }} persist><div>{count}</div></Widget>'
  const appletNativeEdit='<Widget state={{ count: 0 }} persist><div>Native count: {count}</div></Widget>'
  const appletMcpEdit='<Widget state={{ count: 0 }} persist><div>MCP count: {count}</div></Widget>'
  const invalidSource='<Widget><Nope/></Widget>'
  const appletCreate={id:typedAppletId,title:"Typed counter",note_type:"applet",markdown:appletInitial,x:1600,y:1200,parent_id:null}
  const appletEdit={entity_id:typedAppletId,expected_version:1,request_id:randomUUID(),applet_source:appletNativeEdit}
  const appletSteps=[["learn_generate_applet",{}],["write_note",{...appletCreate,markdown:invalidSource}],["write_note",appletCreate],["edit_note",appletEdit],["get_canvas_entity",{entity_id:typedAppletId}]]
  let appletTurn=0,appletCreated,appletReversed,typedAppletState
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model=route.request().postDataJSON()
    assert.deepEqual(model.tools.map(t=>t.function.name).sort(),Object.keys(peers).sort())
    if(appletTurn===1){
      const guide=JSON.parse(model.messages.at(-1).content)
      assert.deepEqual(guide,await call("learn_generate_applet",{}))
      assert.match(guide.guidance,/restricted subset/)
    }else if(appletTurn===2){
      const denial=JSON.parse(model.messages.at(-1).content)
      assert.match(denial.message,/APPLET_SOURCE_INVALID/)
      assert.equal(await call("get_canvas_entity",{entity_id:typedAppletId}),null)
    }else if(appletTurn===3){
      appletCreated=JSON.parse(model.messages.at(-1).content)
      assert.equal(appletCreated.payload.content.markdown,appletInitial)
      assert.deepEqual(appletCreated,await call("get_canvas_entity",{entity_id:typedAppletId}))
      typedAppletState=await call("update_applet_state",{note_id:typedAppletId,expected_version:0,value:{count:11}})
    }else if(appletTurn===4){
      const committed=JSON.parse(model.messages.at(-1).content)
      assert.equal(committed.version,2)
      const native=await call("get_canvas_entity",{entity_id:typedAppletId})
      assert.deepEqual(native.payload,{...appletCreated.payload,version:2,content:{...appletCreated.payload.content,markdown:appletNativeEdit}})
      assert.deepEqual(await call("patch_canvas_entity",{entity_id:typedAppletId,expected_version:1,request_id:appletEdit.request_id,field_patch:{applet_source:appletNativeEdit}}),{...committed,replayed:true})
      const bad=await client.callTool({name:"patch_canvas_entity",arguments:{board_id:board,entity_id:typedAppletId,expected_version:2,request_id:randomUUID(),field_patch:{applet_source:invalidSource}}})
      assert.equal(bad.isError,true)
      assert.match(bad.content[0].text,/APPLET_SOURCE_INVALID/)
      assert.deepEqual(await call("get_canvas_entity",{entity_id:typedAppletId}),native)
      await call("patch_canvas_entity",{entity_id:typedAppletId,expected_version:2,request_id:randomUUID(),field_patch:{applet_source:appletMcpEdit}})
      appletReversed=await call("get_canvas_entity",{entity_id:typedAppletId})
      assert.equal(appletReversed.version,3)
      assert.equal(appletReversed.payload.content.markdown,appletMcpEdit)
      assert.deepEqual(await call("get_applet_state",{note_id:typedAppletId}),typedAppletState)
    }else if(appletTurn===5){
      assert.deepEqual(JSON.parse(model.messages.at(-1).content),appletReversed)
    }
    const step=appletSteps[appletTurn++]
    const delta=step?{tool_calls:[{index:0,id:"typed-applet-"+appletTurn,type:"function",function:{name:step[0],arguments:JSON.stringify(step[1])}}]}:{content:"Applet source parity complete."}
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.getByLabel("Ask this board").fill("Create and revise a declarative counter applet")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Applet source parity complete.",{timeout:30000})
  assert.equal(appletTurn,6)
  await viewer.page.reload()
  const typedAppletRead=await api(viewer.page,"canvas/entity?board_id="+board+"&entity_id="+typedAppletId)
  assert.equal(typedAppletRead.status,200)
  assert.deepEqual(typedAppletRead.body,appletReversed)
  console.log("NATIVE_APPLET_SOURCE_PARITY_PASS",JSON.stringify({guidanceMatches:true,invalidDeniedBoth:true,nativeVersion:2,mcpVersion:3,sharedStateUnchanged:true,replay:true,viewerReload:true}))
  const diagramNodes=[["Start","ellipse"],["Check","diamond"],["Complete","rectangle"]].map(([title,note_type])=>({id:randomUUID(),title,note_type,markdown:title,x:900,y:900,parent_id:null}))
  const diagramLinks=[{id:randomUUID(),source_id:diagramNodes[0].id,target_id:diagramNodes[1].id},{id:randomUUID(),source_id:diagramNodes[1].id,target_id:diagramNodes[2].id,label:"yes"}]
  const diagramSteps=[["learn_generate_diagram",{}],...diagramNodes.map(node=>["write_note",node]),...diagramLinks.map(link=>["link_notes",link])]
  let diagramTurn=0
  const layoutNodes=[],layoutLinks=[]
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model=route.request().postDataJSON()
    assert.deepEqual(model.tools.map(t=>t.function.name).sort(),Object.keys(peers).sort())
    if(diagramTurn===1){
      const guide=JSON.parse(model.messages.at(-1).content)
      assert.deepEqual(guide,await call("learn_generate_diagram",{}))
      assert.match(guide.guidance,/arrange_notes/)
      assert.match(guide.guidance,/Keep each node tight/)
    }else if(diagramTurn>1){
      const [name,args]=diagramSteps[diagramTurn-1]
      const record=JSON.parse(model.messages.at(-1).content)
      assert.equal(record.id,args.id)
      assert.equal(record.version,1)
      assert.deepEqual(record,await call("get_canvas_entity",{entity_id:args.id}))
      if(name==="write_note"){assert.equal(record.payload.style.type,args.note_type);layoutNodes.push(record)}
      else{assert.equal(record.payload.source,args.source_id);assert.equal(record.payload.target,args.target_id);layoutLinks.push(record)}
    }
    const step=diagramSteps[diagramTurn++]
    const delta=step?{tool_calls:[{index:0,id:"diagram-"+diagramTurn,type:"function",function:{name:step[0],arguments:JSON.stringify(step[1])}}]}:{content:"Diagram parity complete."}
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.getByLabel("Ask this board").fill("Create a small flowchart with a decision")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Diagram parity complete.",{timeout:30000})
  assert.equal(diagramTurn,7)
  const layoutLink=layoutLinks[0],layoutLinkId=layoutLink.id
  console.log("NATIVE_DIAGRAM_PARITY_PASS",JSON.stringify({guidanceMatches:true,nodes:layoutNodes.length,links:layoutLinks.length,exactReadback:true}))
  const layoutInput={entities:layoutNodes.map(e=>({entity_id:e.id,expected_version:e.version})),direction:"LR",request_id:randomUUID()}
  const layoutPreview=await call("arrange_notes",{...layoutInput,preview:true})
  assert.equal(layoutPreview.preview,true)
  for(const node of layoutNodes)assert.deepEqual(await call("get_canvas_entity",{entity_id:node.id}),node)
  let layoutTurn=0,layoutReverse
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model=route.request().postDataJSON()
    assert.deepEqual(model.tools.map(t=>t.function.name).sort(),Object.keys(peers).sort())
    let delta
    if(layoutTurn++===0){
      delta={tool_calls:[{index:0,id:"layout-1",type:"function",function:{name:"arrange_notes",arguments:JSON.stringify(layoutInput)}}]}
    }else if(layoutTurn===2){
      const receipt=JSON.parse(model.messages.at(-1).content)
      assert.equal(receipt.preview,false)
      assert.equal(receipt.replayed,false)
      assert.deepEqual(receipt.bounds,layoutPreview.bounds)
      for(const node of layoutNodes){
        const result=receipt.entities.find(e=>e.id===node.id),projected=layoutPreview.entities.find(e=>e.id===node.id)
        assert.deepEqual(result.position,projected.position)
        const actual=await call("get_canvas_entity",{entity_id:node.id})
        assert.equal(actual.version,result.version)
        assert.deepEqual(actual.payload,{...node.payload,version:result.version,properties:{...node.payload.properties,nodePosition:{...node.payload.properties.nodePosition,position:result.position}}})
      }
      assert.deepEqual(await call("arrange_notes",layoutInput),{...receipt,replayed:true})
      const stale=await client.callTool({name:"arrange_notes",arguments:{board_id:board,...layoutInput,request_id:randomUUID()}})
      assert.equal(stale.isError,true)
      assert.match(stale.content[0].text,/VERSION_CONFLICT/)
      await call("arrange_notes",{entities:receipt.entities.map(e=>({entity_id:e.id,expected_version:e.version})),direction:"TB",request_id:randomUUID()})
      layoutReverse=await call("get_canvas_entity",{entity_id:layoutNodes[0].id})
      assert.deepEqual(await call("get_canvas_entity",{entity_id:layoutLinkId}),layoutLink)
      for(const link of layoutLinks)assert.deepEqual(await call("get_canvas_entity",{entity_id:link.id}),link)
      delta={tool_calls:[{index:0,id:"layout-read",type:"function",function:{name:"get_canvas_entity",arguments:JSON.stringify({entity_id:layoutNodes[0].id})}}]}
    }else{
      assert.deepEqual(JSON.parse(model.messages.at(-1).content),layoutReverse)
      delta={content:"Layout parity complete."}
    }
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.getByLabel("Ask this board").fill("Arrange the three layout notes")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Layout parity complete.",{timeout:30000})
  assert.equal(layoutTurn,3)
  await viewer.page.reload()
  const layoutRead=await api(viewer.page,"canvas/entity?board_id="+board+"&entity_id="+layoutNodes[0].id)
  assert.equal(layoutRead.status,200)
  assert.deepEqual(layoutRead.body,layoutReverse)
  console.log("NATIVE_LAYOUT_PARITY_PASS",JSON.stringify({previewNoWrite:true,exactPositions:true,replayed:true,staleDenied:true,viewerReload:true,linkUnchanged:true}))
  await call("patch_canvas_entity",{entity_id:id,expected_version:2,request_id:randomUUID(),field_patch:{label_markdown:"Renamed from MCP"}})
  await page.reload()
  const read = await api(page,"canvas/entity?board_id="+board+"&entity_id="+id)
  assert.equal(read.status,200)
  assert.equal(read.body.version,3)
  assert.equal(read.body.payload.label.markdown,"Renamed from MCP")
  // Reloaded transcripts are per authenticated account and board, never provider settings.
  // Reload can hit the same local Chromium asset retry failure as signup.
  // Never use force-click or retry a mutation; recover the CSS before opening chat.
  const ensureStyled=async tab=>{
    const styled=()=>tab.evaluate(()=>{
      const links=Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
      return links.some(link=>new URL(link.href).pathname.includes("/assets/index-")) &&
        links.every(link=>{try{return !!link.sheet && link.sheet.cssRules.length>0}catch{return false}})
    })
    for(let attempt=0;attempt<2;attempt++){
      try{await expect.poll(styled,{timeout:5000}).toBe(true);break}
      catch(error){
        if(attempt===1)throw error
        console.log("BROWSER_RESUME_STYLESHEET_RETRY")
        await tab.reload({waitUntil:"load"})
      }
    }
  }
  await ensureStyled(page)
  await ensureStyled(viewer.page)
  await page.locator('[data-coachmark="ai-island"]').getByRole("button",{name:"Open full chat",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Layout parity complete.",{timeout:15000})
  await expect(page.getByRole("log")).toContainText("Applet source parity complete.")
  await viewer.page.locator('[data-coachmark="ai-island"]').getByRole("button",{name:"Open full chat",exact:true}).click()
  await expect(viewer.page.getByRole("log")).not.toContainText("Layout parity complete.")
  await page.getByRole("button",{name:"Model settings",exact:true}).click()
  await expect(page.getByLabel("Provider API key")).toHaveValue("")
  await page.getByLabel("Model ID",{exact:true}).fill("fixture-model")
  await page.getByLabel("Provider API key").fill("synthetic-test-key")
  await page.getByRole("button",{name:"Done",exact:true}).click()
  let resumed=0
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model=route.request().postDataJSON()
    const prior=model.messages.slice(0,-1).map(m=>m.content).join("\n")
    if(resumed===0){
      assert.match(prior,/Layout parity complete/)
      assert.ok(prior.includes(layoutNodes[0].id),"prior tool result entity ID restored")
      assert.match(prior,/ToolCall name="get_canvas_entity"/)
      assert.ok(model.messages.at(-1).content.includes('"board_id":"'+board+'"'))
      assert.match(model.messages.at(-1).content,/"current_folder":null/)
      assert.match(model.messages.at(-1).content,/"selected_entity_ids":/)
      assert.ok(!JSON.stringify(model.messages).includes("synthetic-test-key"))
    }else{
      assert.deepEqual(JSON.parse(model.messages.at(-1).content),layoutReverse)
    }
    const delta=resumed++===0?{tool_calls:[{index:0,id:"resume-read",type:"function",function:{name:"get_canvas_entity",arguments:JSON.stringify({entity_id:layoutNodes[0].id})}}]}:{content:"Conversation resumed."}
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.getByLabel("Ask this board").fill("Read the first diagram node from our previous conversation")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Conversation resumed.",{timeout:30000})
  assert.equal(resumed,2)
  console.log("NATIVE_CHAT_RESUME_PASS",JSON.stringify({historyAfterReload:true,toolResultsRestored:true,accountIsolated:true,boardContext:true,keyNotPersisted:true,readbackMatches:true}))
  // Use real nested nodes to cross the server scan boundary.
  const folderId = randomUUID()
  const makeNode = (nodeId, overrides) => call("create_canvas_entity", {kind:"node",payload:{
    ...record.payload,id:nodeId,version:1,...overrides,
  }})
  await makeNode(folderId,{style:{...record.payload.style,type:"folder"}})
  const children = Array.from({length:25}, () => randomUUID())
  for (const child of children) {
    await makeNode(child,{parentId:folderId,content:{markdown:"Nested поиск fixture"}})
  }
  let offset = 0
  const hits = []
  do {
    const input = {query:"ПОИСК",offset}
    const result = await call("search_notes",input)
    const native = await api(page,"canvas/search",{board_id:board,...input})
    assert.equal(native.status,200)
    assert.deepEqual(native.body,result)
    hits.push(...result.matches)
    assert.ok(result.next_offset === null || result.next_offset > offset)
    offset = result.next_offset
  } while (offset !== null)
  assert.deepEqual(hits.map(hit => hit.id).sort(),children.sort())
  assert.ok(hits.every(hit => hit.parent_id === folderId && hit.version === 1))
  const denied = await client.callTool({name:"search_notes",arguments:{board_id:randomUUID(),query:"fixture"}})
  assert.equal(denied.isError,true)
  assert.match(denied.content[0].text,/BOARD_ACCESS_DENIED/)
  // Real file picker ingestion, independent authorized MCP reader, and native
  // chat retrieval after reload. Only the model transport is scripted.
  const reader=await connect(await authorize(viewer,board,"board:read","Document citation rehearsal"))
  const readDoc=query=>reader.callTool({name:"doc_search",arguments:{board_id:board,query}}).then(success)
  assert.ok(!(await reader.listTools()).tools.some(t=>t.name==="write_document"))
  await page.bringToFront()
  const drawer=page.locator('[data-slot="sheet-content"][data-fit-edge="right"]')
  if(await drawer.isVisible())await drawer.getByRole("button",{name:"Close",exact:true}).click()
  await page.getByRole("button",{name:"More actions",exact:true}).click()
  await page.getByRole("menuitem",{name:/^Document/}).click()
  const uploadDialog=page.getByRole("dialog",{name:"Upload a document"})
  const initialText="# Research\n\nThe quasar is blue."
  await uploadDialog.locator('input[type="file"]').setInputFiles({name:"Shared passage.md",mimeType:"text/markdown",buffer:Buffer.from(initialText)})
  const uploaded=page.waitForResponse(r=>r.url().includes("/canvas/write-document")&&r.request().method()==="POST")
  await uploadDialog.getByRole("button",{name:"Upload & Parse"}).click()
  const uploadedResponse=await uploaded
  assert.equal(uploadedResponse.status(),201,await uploadedResponse.text())
  const doc=await uploadedResponse.json()
  assert.equal(doc.version,1);assert.equal(doc.documentVersion,1)
  const storedDoc=await call("get_canvas_entity",{entity_id:doc.id})
  assert.equal(storedDoc.payload.type,"document")
  const firstCitation=await readDoc("quasar")
  assert.equal(firstCitation.results.length,1)
  assert.equal(firstCitation.results[0].docId,doc.id)
  assert.equal(firstCitation.results[0].docTitle,"Shared passage.md")
  assert.equal(firstCitation.results[0].documentVersion,1)
  assert.match(firstCitation.results[0].text,/The quasar is blue/)
  await page.reload()
  await ensureStyled(page)
  await page.locator('[data-coachmark="ai-island"]').getByRole("button",{name:"Open full chat",exact:true}).click()
  await page.getByRole("button",{name:"Model settings",exact:true}).click()
  await page.getByLabel("Model ID",{exact:true}).fill("fixture-model")
  await page.getByLabel("Provider API key").fill("synthetic-test-key")
  await page.getByRole("button",{name:"Done",exact:true}).click()
  let docTurn=0
  let replaced
  const replacement={id:doc.id,expected_version:1,request_id:randomUUID(),title:"Shared passage.md",markdown:"The lighthouse is green.",pages:1}
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model=route.request().postDataJSON()
    assert.deepEqual(model.tools.map(t=>t.function.name).sort(),Object.keys(peers).sort())
    let delta
    if(docTurn===0){
      delta={tool_calls:[{index:0,id:"doc-read-1",type:"function",function:{name:"doc_search",arguments:JSON.stringify({query:"quasar"})}}]}
    }else if(docTurn===1){
      assert.deepEqual(JSON.parse(model.messages.at(-1).content),firstCitation)
      replaced=await call("write_document",replacement)
      assert.equal(replaced.version,2);assert.equal(replaced.documentVersion,2)
      assert.deepEqual(await call("write_document",replacement),{...replaced,replayed:true})
      delta={tool_calls:[{index:0,id:"doc-read-2",type:"function",function:{name:"doc_search",arguments:JSON.stringify({query:"lighthouse"})}}]}
    }else if(docTurn===2){
      const citation=await readDoc("lighthouse")
      assert.deepEqual(JSON.parse(model.messages.at(-1).content),citation)
      assert.deepEqual(citation.results,[{docId:doc.id,docTitle:replacement.title,chunkId:doc.id+"#0",text:replacement.markdown,documentVersion:2,entityVersion:2}])
      assert.deepEqual((await readDoc("quasar")).results,[])
      delta={content:"Document citation parity complete."}
    }else throw new Error("Unexpected document model turn")
    docTurn++
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.getByLabel("Ask this board").fill("Find and cite the uploaded document")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Document citation parity complete.",{timeout:30000})
  assert.equal(docTurn,3)
  await viewer.page.goto(origin+"/boards/"+board)
  const docRead=await api(viewer.page,"canvas/entity?board_id="+board+"&entity_id="+doc.id)
  assert.equal(docRead.status,200)
  assert.equal(docRead.body.version,2)
  assert.deepEqual(docRead.body,await call("get_canvas_entity",{entity_id:doc.id}))
  console.log("NATIVE_DOCUMENT_PARITY_PASS",JSON.stringify({actualMarkdownUpload:true,independentViewerMcp:true,exactCitations:true,ownerReload:true,version:2,documentVersion:2,replayed:true}))
  const formatId=randomUUID()
  const original=await call("write_note",{id:formatId,title:"Format parity",markdown:"Preserve this content",note_type:"sheet",x:300,y:400})
  const formatInput={entity_id:formatId,expected_version:1,request_id:randomUUID(),
    patch:{position:{x:610,y:720},size:{width:520,height:380},style:{backgroundColor:"#fed7aa",strokeColor:"#123456",fontSize:"L",textAlign:"left"},pinned:true}}
  let formatTurn=0,reverse
  const slideId=randomUUID()
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model=route.request().postDataJSON()
    let delta
    if(formatTurn===0){
      delta={tool_calls:[{index:0,id:"format-write",type:"function",function:{name:"format_canvas_entity",arguments:JSON.stringify(formatInput)}}]}
    }else if(formatTurn===1){
      const receipt=JSON.parse(model.messages.at(-1).content)
      assert.equal(receipt.entities[0].id,formatId)
      assert.equal(receipt.entities[0].version,2)
      const committed=await call("get_canvas_entity",{entity_id:formatId})
      assert.equal(committed.version,2)
      assert.deepEqual(committed.payload,{...original.payload,version:2,
        properties:{...original.payload.properties,nodePosition:{type:"position",position:formatInput.patch.position},
          nodeSize:{type:"size",size:formatInput.patch.size},pinned:{type:"boolean",boolean:true}},
        style:{...original.payload.style,...formatInput.patch.style}})
      assert.deepEqual(await call("format_canvas_entity",formatInput),{...receipt,replayed:true})
      const stale=await client.callTool({name:"format_canvas_entity",arguments:{board_id:board,...formatInput,request_id:randomUUID()}})
      assert.equal(stale.isError,true);assert.match(stale.content[0].text,/VERSION_CONFLICT/)
      await call("format_canvas_entity",{entity_id:formatId,expected_version:2,request_id:randomUUID(),patch:{style:{strokeStyle:"dashed"},position:{x:680,y:720}}})
      reverse=await call("get_canvas_entity",{entity_id:formatId})
      assert.equal(reverse.version,3)
      delta={tool_calls:[{index:0,id:"format-read",type:"function",function:{name:"get_canvas_entity",arguments:JSON.stringify({entity_id:formatId})}}]}
    }else if(formatTurn===2){
      assert.deepEqual(JSON.parse(model.messages.at(-1).content),reverse)
      delta={tool_calls:[{index:0,id:"slide-create",type:"function",function:{name:"write_note",arguments:JSON.stringify({id:slideId,title:"Sprint overview",markdown:"",note_type:"slide",x:1800,y:1200})}}]}
    }else if(formatTurn===3){
      const slide=JSON.parse(model.messages.at(-1).content)
      assert.equal(slide.payload.style.type,"slide")
      assert.equal(slide.payload.properties.slideName.text,"Sprint overview")
      assert.deepEqual(slide.payload.properties.nodeSize.size,{width:960,height:540})
      assert.deepEqual(slide,await call("get_canvas_entity",{entity_id:slideId}))
      await call("format_canvas_entity",{entity_id:slideId,expected_version:1,request_id:randomUUID(),patch:{slide_name:"Sprint closeout"}})
      reverse=await call("get_canvas_entity",{entity_id:slideId})
      delta={tool_calls:[{index:0,id:"slide-read",type:"function",function:{name:"get_canvas_entity",arguments:JSON.stringify({entity_id:slideId})}}]}
    }else if(formatTurn===4){
      assert.deepEqual(JSON.parse(model.messages.at(-1).content),reverse)
      assert.equal(reverse.payload.properties.slideName.text,"Sprint closeout")
      assert.equal(reverse.version,2)
      delta={content:"Typed format parity complete."}
    }else throw new Error("Unexpected format model turn")
    formatTurn++
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.bringToFront()
  await page.getByLabel("Ask this board").fill("Resize and format the note, then create a slide frame")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Typed format parity complete.",{timeout:30000})
  assert.equal(formatTurn,5)
  console.log("NATIVE_FORMAT_PARITY_PASS",JSON.stringify({boardDiscoveryMapped:true,slideFrame:true,slideVersion:2,version:3,exactReadback:true,replay:true,staleDenied:true,unrelatedContentPreserved:true}))
  const pixel="data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jDKsAAAAASUVORK5CYII="
  const imageId=randomUUID(),inkId=randomUUID(),anchorId=randomUUID()
  const stroke={samples:[{x:2100,y:1800,pressure:0.4},{x:2140,y:1840,pressure:0.8},{x:2180,y:1800,pressure:0.6}],size:5}
  const artifactCases=[
    {label:"Image",id:imageId,tool:"write_canvas_artifact",args:{id:imageId,title:"Image parity",artifact:{type:"image",image:{url:pixel,caption:"Before"},position:{x:1900,y:1800},size:{width:120,height:120}}},
      patch:{image_reference:{url:pixel,caption:"After"}},check:(record)=>assert.equal(record.payload.properties.imageUrl.image.caption,"After")},
    {label:"Ink",id:inkId,tool:"write_canvas_artifact",args:{id:inkId,title:"Ink parity",artifact:{type:"ink",stroke,stroke_color:"#2468ac"}},
      patch:{ink_stroke:{...stroke,size:8}},check:(record)=>assert.equal(record.payload.properties.inkData.size,8)},
    {label:"Anchor",id:anchorId,tool:"link_notes",args:{id:anchorId,label:"Anchor parity",anchors:{source:{world_point:{x:2000,y:1600}},target:{node_id:imageId,local_offset:{x:12,y:15}},control_point:{x:2010,y:1700}}},
      patch:{connector_anchors:{source:{node_id:imageId,local_offset:{x:25,y:30}},target:{world_point:{x:2200,y:1600}},control_point:null}},
      check:(record)=>{assert.equal(record.payload.source,imageId);assert.equal(record.payload.target,"");assert.deepEqual(record.payload.properties.startPoint.position,{x:25,y:30});assert.equal(record.payload.properties.startPoint.isLocalOffset,true);assert.equal(record.payload.properties.endPoint.isLocalOffset,false);assert.equal(record.payload.properties.edgeControlPoint.position,undefined)}}
  ]
  for(const entry of artifactCases){
    let turn=0,committed
    await page.unroute("https://api.openai.com/v1/chat/completions")
    await page.route("https://api.openai.com/v1/chat/completions",async route=>{
      const model=route.request().postDataJSON()
      let delta
      if(turn===0){
        delta={tool_calls:[{index:0,id:"artifact-create",type:"function",function:{name:entry.tool,arguments:JSON.stringify(entry.args)}}]}
      }else if(turn===1){
        const created=JSON.parse(model.messages.at(-1).content)
        assert.equal(created.id,entry.id);assert.equal(created.version,1)
        assert.deepEqual(created,await call("get_canvas_entity",{entity_id:entry.id}))
        const update={entity_id:entry.id,expected_version:1,request_id:randomUUID(),patch:entry.patch}
        const receipt=await call("format_canvas_entity",update)
        assert.equal(receipt.entities[0].version,2)
        assert.deepEqual(await call("format_canvas_entity",update),{...receipt,replayed:true})
        committed=await call("get_canvas_entity",{entity_id:entry.id})
        entry.check(committed)
        delta={tool_calls:[{index:0,id:"artifact-read",type:"function",function:{name:"get_canvas_entity",arguments:JSON.stringify({entity_id:entry.id})}}]}
      }else if(turn===2){
        assert.deepEqual(JSON.parse(model.messages.at(-1).content),committed)
        delta={content:entry.label+" artifact parity complete."}
      }else throw new Error("Unexpected artifact model turn")
      turn++
      await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
    })
    await page.getByLabel("Ask this board").fill("Create and inspect "+entry.label)
    await page.getByRole("button",{name:"Send",exact:true}).click()
    await expect(page.getByRole("log")).toContainText(entry.label+" artifact parity complete.",{timeout:30000})
    assert.equal(turn,3)
    const independent=await api(viewer.page,"canvas/entity?board_id="+board+"&entity_id="+entry.id)
    assert.equal(independent.status,200);assert.deepEqual(independent.body,committed)
  }
  console.log("NATIVE_ARTIFACT_PARITY_PASS",JSON.stringify({image:true,ink:true,anchors:true,exactReadback:true,independentViewer:true,replay:true,version:2}))
  // Explicit opt-in persists the selected provider model across native reloads.
  await page.getByRole("button",{name:"Model settings",exact:true}).click()
  const modelInput=page.getByLabel("Model ID",{exact:true})
  const keyInput=page.getByLabel("Provider API key",{exact:true})
  await expect(modelInput).toBeEnabled()
  await page.getByLabel("Provider",{exact:true}).selectOption("openai")
  await modelInput.fill("fixture-reloaded-model")
  await keyInput.fill("synthetic-test-key")
  await page.getByRole("checkbox",{name:"Remember provider keys on this device"}).check()
  await page.getByRole("button",{name:"Done",exact:true}).click()
  await page.reload()
  await ensureStyled(page)
  await page.getByRole("button",{name:"Model settings",exact:true}).click()
  await expect(modelInput).toHaveValue("fixture-reloaded-model")
  await expect(keyInput).not.toHaveValue("")
  await expect(page.getByRole("checkbox",{name:"Remember provider keys on this device"})).toBeChecked()
  await page.getByRole("button",{name:"Done",exact:true}).click()
  let restoredRequests=0
  await page.unroute("https://api.openai.com/v1/chat/completions")
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model=route.request().postDataJSON()
    assert.equal(model.model,"fixture-reloaded-model")
    assert.ok(route.request().headers().authorization==="Bearer synthetic-test-key")
    assert.ok(!JSON.stringify(model.messages).includes("synthetic-test-key"))
    restoredRequests++
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta:{content:"Restored model request complete."}}]})+"\n\ndata: [DONE]\n\n"})
  })
  await page.getByLabel("Ask this board").fill("Verify restored model")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Restored model request complete.",{timeout:30000})
  assert.equal(restoredRequests,1)
  await viewer.page.reload()
  await ensureStyled(viewer.page)
  await viewer.page.getByRole("button",{name:"Model settings",exact:true}).click()
  await expect(viewer.page.getByLabel("Model ID",{exact:true})).toHaveValue("")
  await expect(viewer.page.getByLabel("Provider API key",{exact:true})).toHaveValue("")
  await viewer.page.getByRole("button",{name:"Done",exact:true}).click()
  await page.bringToFront()
  await page.getByRole("button",{name:"Model settings",exact:true}).click()
  await page.getByRole("button",{name:"Forget keys on this device",exact:true}).click()
  await expect(keyInput).toHaveValue("")
  await expect(modelInput).toHaveValue("fixture-reloaded-model")
  await page.getByRole("button",{name:"Done",exact:true}).click()
  await page.reload()
  await ensureStyled(page)
  await page.getByRole("button",{name:"Model settings",exact:true}).click()
  await expect(modelInput).toHaveValue("fixture-reloaded-model")
  await expect(keyInput).toHaveValue("")
  await expect(page.getByRole("checkbox",{name:"Remember provider keys on this device"})).not.toBeChecked()
  await page.getByRole("button",{name:"Done",exact:true}).click()
  console.log("NATIVE_MODEL_SETTINGS_PASS",JSON.stringify({requestAfterReload:true,explicitOptIn:true,independentViewer:true,forgotKey:true,modelPreserved:true}))
  console.log("NATIVE_ASSISTANT_PARITY_PASS",JSON.stringify({tools:Object.keys(peers).sort(),version:3}))
}
