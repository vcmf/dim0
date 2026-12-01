import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { expect } from "@playwright/test"


/** Run the shipped composer and browser agent. Only the provider transport is scripted. */
export async function nativeAssistantProof({ board, owner, origin, authorize, connect, success, api }) {
  const page = owner.page
  const client = await connect(await authorize(owner, board, "board:read board:write", "Assistant parity rehearsal"))
  const call = (name, args) => client.callTool({name, arguments:{board_id:board, ...args}}).then(success)
  const externalTools = new Set((await client.listTools()).tools.map(t => t.name))
  const id = randomUUID()
  const request = randomUUID()
  const applet = randomUUID()
  const steps = [
    ["list_canvas_entities", {}], ["write_note", {id,title:"Sprint proof",markdown:"Paired test",x:20,y:90}],
    ["get_canvas_entity", {entity_id:id}],
    ["edit_note", {entity_id:id,expected_version:1,request_id:request,title:"Renamed from chat"}],
    ["get_applet_state", {note_id:applet}],
    ["update_applet_state", {note_id:applet,expected_version:0,value:{count:7}}],
    ["search_notes",{query:"paired test"}],
  ]
  const peers = {search_notes:"search_notes",get_applet_state:"get_applet_state",update_applet_state:"update_applet_state",list_canvas_entities:"list_canvas_entities",get_canvas_entity:"get_canvas_entity",write_note:"create_canvas_entity",edit_note:"patch_canvas_entity"}
  let turn = 0
  await page.route("https://api.openai.com/v1/chat/completions", async route => {
    const body = route.request().postDataJSON()
    assert.deepEqual(body.tools.map(t => t.function.name).sort(), Object.keys(peers).sort())
    for (const peer of Object.values(peers)) assert.ok(externalTools.has(peer), peer)
    if (turn > 0) {
      const result = JSON.parse(body.messages.at(-1).content)
      assert.ok(!result.error, JSON.stringify(result))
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
  await page.getByLabel("Ask this board").fill("Create a note and rename it")
  await page.getByRole("button",{name:"Send",exact:true}).click()
  await expect(page.getByRole("log")).toContainText("Paired operation complete.",{timeout:30000})
  assert.equal(turn,8)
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
  await call("patch_canvas_entity",{entity_id:id,expected_version:2,request_id:randomUUID(),field_patch:{label_markdown:"Renamed from MCP"}})
  await page.reload()
  const read = await api(page,"canvas/entity?board_id="+board+"&entity_id="+id)
  assert.equal(read.status,200)
  assert.equal(read.body.version,3)
  assert.equal(read.body.payload.label.markdown,"Renamed from MCP")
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
  console.log("NATIVE_ASSISTANT_PARITY_PASS",JSON.stringify({tools:steps.map(s=>s[0]),version:3}))
}
