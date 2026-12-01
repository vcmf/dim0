import assert from "node:assert/strict"
import { randomUUID } from "node:crypto"
import { expect } from "@playwright/test"
import { safeException } from "./browser-diagnostics.mjs"
import { navigateStyled } from "./styled-navigation.mjs"

/** Exercise the restored Jazz UI against disposable, independently authenticated browser accounts. */
export async function uiRegressionProof({owner,viewer,board,origin,authorize,connect,success,api,diagnostics,capture=async()=>{}}) {
  const page=owner.page, other=viewer.page, results=[]
  const run=async(name,fn)=>{
    try{if(diagnostics)await diagnostics.step(page,name,null,fn);else await fn();results.push({name,status:"PASS"});console.log("UI_PASS",name);await capture(name,page)}
    catch(e){const detail=safeException(e);results.push({name,status:"FAIL",detail});console.log("UI_FAIL",name,JSON.stringify(detail));await capture(name+"-FAIL",page).catch(()=>{})}
  }
  const go=async(p,id=board,root=null,sheet=null)=>{
    await navigateStyled(p,origin+"/boards/"+id+(sheet?"/sheets/"+sheet:"")+(root?"?root_id="+root:""))
    await expect(p.getByRole("navigation",{name:"Breadcrumb",exact:true})).toBeVisible({timeout:20000})
  }
  const client=await connect(await authorize(owner,board,"board:read board:write","UI regression rehearsal"))
  const call=(name,args)=>client.callTool({name,arguments:{board_id:board,...args}}).then(success)
  const folderA=randomUUID(),folderB=randomUUID(),sheet=randomUUID(),sheet2=randomUUID()
  const original="A verified answer with **bold** text."
  const openSettings=async()=>{
    await page.getByRole("button",{name:"Model settings",exact:true}).click()
    await page.getByLabel("Model ID",{exact:true}).fill("fixture-model")
    await page.getByLabel("Provider API key").fill("synthetic-test-key")
  }
  const send=async(question)=>{
    await page.getByLabel("Ask this board").fill(question)
    await page.getByRole("button",{name:"Send",exact:true}).click()
  }
  const contexts=[]
  let providerCalls=0
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    providerCalls++
    const body=route.request().postDataJSON()
    const content=body.messages.at(-1).content
    let delta
    if(body.tools.some(t=>t.function.name==="plan_answer_diagram")){
      assert.equal(content,original)
      delta={tool_calls:[{index:0,id:"plan-"+providerCalls,type:"function",function:{name:"plan_answer_diagram",arguments:JSON.stringify({nodes:[{id:"a",title:"Root",markdown:"first"},{id:"b",title:"Branch",markdown:"second"}],links:[{source:"a",target:"b",label:"relates"}]})}}]}
    }else{
      contexts.push(content)
      delta={content:original}
    }
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"})
  })
  await run("83-scroll-24-boards",async()=>{
    for(let i=0;i<24;i++){const r=await api(page,"boards",{title:"Sprint fixture "+String(i).padStart(2,"0")});assert.equal(r.status,201)}
    await page.setViewportSize({width:430,height:800})
    await navigateStyled(page,origin+"/boards")
    await expect(page.getByRole("button",{name:/Sprint fixture/})).toHaveCount(24,{timeout:15000})
    const scroller=page.locator("main.max-w-5xl").locator("..")
    const metrics=await scroller.evaluate(el=>({h:el.clientHeight,scroll:el.scrollHeight}))
    assert.ok(metrics.scroll>metrics.h,JSON.stringify(metrics))
    await page.mouse.move(220,500)
    await page.mouse.wheel(0,12000)
    await expect.poll(()=>scroller.evaluate(el=>el.scrollTop),{timeout:5000}).toBeGreaterThan(1000)
    await expect(page.getByLabel("Open by board ID")).toBeInViewport()
    await expect(page.getByRole("button",{name:"Open board",exact:true})).toBeInViewport()
    await capture("83-bottom-mobile",page)
  })
  await run("84-local-and-jazz-catalogue",async()=>{
    await page.setViewportSize({width:1440,height:900})
    await navigateStyled(page,origin+"/")
    await expect(page.getByText("On this device",{exact:true})).toBeVisible()
    await page.getByRole("button",{name:"New Board",exact:true}).click()
    await expect(page).toHaveURL(/\/local\/[a-f0-9-]+/,{timeout:20000})
    const localPath=new URL(page.url()).pathname
    await navigateStyled(page,origin+"/boards")
    await expect(page.getByRole("button",{name:"Untitled board",exact:true})).toBeVisible()
    await page.getByRole("button",{name:"Untitled board",exact:true}).click()
    await expect(page).toHaveURL(origin+localPath)
    await navigateStyled(page,origin+"/boards")
    await page.getByRole("button",{name:/Persistent catalog rehearsal/}).click()
    await expect(page).toHaveURL(origin+"/boards/"+board)
  })
  await run("85-sidebar-navigation",async()=>{
    await go(page)
    await page.getByRole("button",{name:"Toggle Sidebar",exact:true}).click()
    const sidebar=page.locator('[data-sidebar="sidebar"]').filter({has:page.getByText("SashAI",{exact:true})})
    await expect(sidebar.getByRole("button",{name:"Settings",exact:true})).toBeVisible()
    await sidebar.getByRole("button",{name:"Settings",exact:true}).click()
    await expect(page).toHaveURL(origin+"/settings")
    await expect(sidebar.getByRole("button",{name:"Boards",exact:true})).toBeVisible()
    await sidebar.getByRole("button",{name:"Boards",exact:true}).click()
    await expect(page).toHaveURL(origin+"/boards")
    await page.setViewportSize({width:430,height:800})
    await go(page)
    await page.getByRole("button",{name:"Toggle Sidebar",exact:true}).click()
    await expect(page.getByRole("button",{name:"Close sidebar",exact:true})).toBeVisible()
    await capture("85-mobile-sidebar",page)
    await page.getByRole("button",{name:"Close sidebar",exact:true}).click()
    await expect(page.getByRole("button",{name:"Share this board",exact:true})).toBeVisible()
    await page.setViewportSize({width:1440,height:900})
  })
  await run("86-breadcrumb",async()=>{
    await call("create_folder",{id:folderA,title:"Architecture A",x:0,y:0,parent_id:null})
    await call("create_folder",{id:folderB,title:"Architecture B",x:0,y:0,parent_id:folderA})
    await call("write_note",{id:sheet,title:"Page One",markdown:"Fixture page content",note_type:"sheet",x:0,y:0,parent_id:folderB})
    await call("write_note",{id:sheet2,title:"Page Two",markdown:"Second page",note_type:"sheet",x:400,y:0,parent_id:folderB})
    await go(page,board,folderB,sheet)
    const nav=page.getByRole("navigation",{name:"Breadcrumb",exact:true})
    await expect(nav).toContainText("Page One")
    const [crumbBox,toolbarBox]=await Promise.all([nav.boundingBox(),page.getByRole("toolbar",{name:"Board toolbar",exact:true}).boundingBox()])
    assert.ok(crumbBox&&toolbarBox&&(crumbBox.x+crumbBox.width<=toolbarBox.x+1||crumbBox.y+crumbBox.height<=toolbarBox.y+1),"Breadcrumb and tools must not overlap")
    await nav.getByRole("button",{name:"Show intermediate levels"}).click()
    await page.getByRole("menuitem",{name:"Architecture A",exact:true}).click()
    await expect(page).toHaveURL(u=>u.searchParams.get("root_id")===folderA)
    await expect(nav).toContainText("Architecture A")
  })
  await run("87-presence",async()=>{
    await go(page)
    const invite=await api(page,"invite",{board_id:board,role:"viewer"})
    assert.equal(invite.status,201)
    const joined=await api(other,"join",{board_id:board,token:new URL(invite.body.invite_url).searchParams.get("invite")})
    assert.equal(joined.status,200)
    await go(other)
    // Keep both browser sessions visible; actual pointer moves are projected into the other tab.
    await page.bringToFront()
    await page.mouse.move(500,400)
    await expect(other.getByRole("button",{name:"1 peer online"})).toBeVisible({timeout:12000})
    await expect(other.locator("[data-peer-cursor]")).toHaveCount(1,{timeout:8000})
    await go(other,board,folderB)
    await expect(other.locator("[data-peer-cursor]")).toHaveCount(0)
    await expect(other.getByRole("button",{name:"1 peer online"})).toHaveCount(0)
    await go(other)
    await expect(other.getByRole("button",{name:"1 peer online"})).toBeVisible({timeout:12000})
  })
  await run("88-page-context",async()=>{
    await go(page,board,folderB,sheet)
    await expect(page.locator('[data-coachmark="ai-island"]')).toContainText("@page")
    await openSettings()
    await page.getByRole("button",{name:"Done",exact:true}).click()
    await send("What is on page one?")
    await expect(page.getByRole("log")).toContainText("A verified answer",{timeout:20000})
    assert.ok(contexts.at(-1).includes(sheet)&&contexts.at(-1).includes('"active_page"'))
    await page.locator('[data-coachmark="ai-island"]').getByRole("button",{name:"Open full chat",exact:true}).click()
    await expect(page.getByText("@page",{exact:true})).toBeVisible()
    await send("Read this page again")
    await expect.poll(()=>contexts.length).toBeGreaterThanOrEqual(2)
    assert.ok(contexts.at(-1).includes(sheet))
    await go(page,board,folderB,sheet2)
    await expect(page.locator('[data-coachmark="ai-island"]')).toContainText("@page")
    await openSettings()
    await page.getByRole("button",{name:"Done",exact:true}).click()
    await send("Read page two")
    await expect.poll(()=>contexts.length).toBeGreaterThanOrEqual(3)
    assert.ok(contexts.at(-1).includes(sheet2))
    await go(page,board,folderB)
    await expect(page.locator('[data-coachmark="ai-island"]')).toContainText("@board")
  })
  await run("89-response-actions",async()=>{
    await go(page,board,folderB)
    await openSettings()
    await page.getByRole("button",{name:"Done",exact:true}).click()
    await send("Answer for transformations")
    await expect(page.locator("[data-assistant-answer]")).toContainText("A verified answer",{timeout:20000})
    const before=(await call("list_canvas_entities",{limit:500})).entities
    const action=kind=>page.locator("[data-assistant-answer]").getByRole("button",{name:kind,exact:true})
    const calls=providerCalls
    await action("Notify").click()
    await expect.poll(async()=> (await call("list_canvas_entities",{limit:500})).entities.length,{timeout:15000}).toBe(before.length+1)
    assert.equal(providerCalls,calls)
    const after=(await call("list_canvas_entities",{limit:500})).entities
    const saved=after.find(e=>!before.some(b=>b.id===e.id))
    assert.equal(saved.payload.content.markdown,original)
    assert.equal(saved.payload.parentId,folderB)
    let previous=after
    const box=e=>({y:e.payload.properties.nodePosition.position.y,h:e.payload.properties.nodeSize.size.height})
    for(const [kind,count] of [["Mapify",before.length+4],["Schemify",before.length+7]]){
      // Each action: fail before submission, lose the committed response, reload
      // (without a configured model), then replay the identical pending command.
      const pattern="**/patchboard-private/api/canvas/create-answer-diagram"
      const commands=[],receipts=[],failures=[]
      const modelCalls=providerCalls
      const intercept=async route=>{
        try{
          commands.push(route.request().postDataJSON())
          if(commands.length===1){await route.abort("failed");return}
          const response=await route.fetch()
          assert.equal(response.status(),200)
          receipts.push(await response.json())
          if(commands.length===2)await route.abort("failed")
          else await route.fulfill({response})
        }catch(error){failures.push(safeException(error));await route.abort().catch(()=>{})}
      }
      await page.route(pattern,intercept)
      try{
        await action(kind).click()
        await expect(page.getByText("Diagram not confirmed. Retry this action in the original folder.",{exact:true})).toBeVisible({timeout:20000})
        assert.equal(commands.length,1)
        assert.equal((await call("list_canvas_entities",{limit:500})).entities.length,previous.length)
        await expect(action(kind)).toBeEnabled()
        await action(kind).click()
        await expect.poll(()=>receipts.length,{timeout:20000}).toBe(1)
        await expect(action(kind)).toBeEnabled({timeout:20000})
        assert.deepEqual(commands[0],commands[1])
        assert.equal(receipts[0].replayed,false)
        assert.equal((await call("list_canvas_entities",{limit:500})).entities.length,count)
        // Pending plan is available after reload even though provider settings are not.
        await go(page,board,folderB)
        await expect(action(kind)).toBeEnabled({timeout:20000})
        await action(kind).click()
        await expect.poll(()=>receipts.length,{timeout:20000}).toBe(2)
        await expect(page.getByText("Answer added to board",{exact:true})).toBeVisible({timeout:20000})
        assert.deepEqual(failures,[])
        assert.deepEqual(commands[1],commands[2])
        assert.deepEqual(receipts[1],{...receipts[0],replayed:true})
        assert.equal(providerCalls,modelCalls+1,"No additional planner call for either retry")
        assert.equal(await page.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith("jazz-answer-diagram:v1:")).length),0)
      }finally{await page.unroute(pattern,intercept)}
      const now=(await call("list_canvas_entities",{limit:500})).entities
      assert.equal(now.length,count)
      const fresh=now.filter(e=>e.kind==="node"&&!previous.some(p=>p.id===e.id))
      const old=previous.filter(e=>e.kind==="node"&&e.payload.parentId===folderB)
      assert.equal(fresh.length,2)
      assert.ok(Math.min(...fresh.map(e=>box(e).y))>=Math.max(...old.map(e=>box(e).y+box(e).h))+80-1e-6,"New layout must sit below existing content")
      previous=now
      console.log("DIAGRAM_RETRY_PASS",kind,"abort, lost response, reload, exact replay")
      if(kind==="Mapify"){await openSettings();await page.getByRole("button",{name:"Done",exact:true}).click()}
    }
    const created=(await call("list_canvas_entities",{limit:500})).entities.filter(e=>!before.some(b=>b.id===e.id))
    assert.equal(created.filter(e=>e.kind==="link").length,2)
    assert.ok(created.every(e=>e.payload.parentId===folderB))
  })
  await run("90-settings-sections",async()=>{
    await go(page)
    await openSettings()
    for(const name of ["General","Web search","Code interpreter","Documents","Model providers"]){
      await page.getByRole("button",{name,exact:true}).click()
      await expect(page.getByRole("heading",{name,exact:true})).toBeVisible()
    }
    await page.setViewportSize({width:430,height:800})
    await expect(page.getByLabel("Provider API key")).toBeVisible()
    await capture("90-mobile-settings",page)
    await page.getByRole("button",{name:"Done",exact:true}).click()
    await page.setViewportSize({width:1440,height:900})
  })
  await run("91-timestamps",async()=>{
    await go(page)
    await page.locator('[data-coachmark="ai-island"]').getByRole("button",{name:"Open full chat",exact:true}).click()
    await expect(page.getByRole("log")).toContainText("Answer for transformations",{timeout:10000})
    assert.ok(!(await page.getByRole("log").textContent()).includes("Pending…"))
    await expect(page.getByRole("log")).toContainText(/\d{4}/)
  })
  await run("92-replace-document",async()=>{
    await go(page,board,folderB)
    const upload=async(content)=>{
      await page.getByRole("button",{name:"More actions",exact:true}).click()
      await page.getByRole("menuitem",{name:/^Document/}).click()
      const dialog=page.getByRole("dialog",{name:"Upload a document"})
      await dialog.locator('input[type=file]').setInputFiles({name:"replacement-proof.md",mimeType:"text/markdown",buffer:Buffer.from(content)})
      await dialog.getByRole("button",{name:"Upload & Parse",exact:true}).click()
    }
    await upload("original_unique_fixture")
    await expect.poll(async()=> (await call("doc_search",{query:"original_unique_fixture"})).results?.length??0,{timeout:15000}).toBeGreaterThan(0)
    const originalDoc=(await call("doc_search",{query:"original_unique_fixture"})).results[0]
    await upload("changed_unique_fixture")
    await expect(page.getByRole("alertdialog",{name:"Replace document?"})).toBeVisible()
    await page.getByRole("alertdialog").getByRole("button",{name:"Cancel",exact:true}).click()
    assert.equal((await call("get_canvas_entity",{entity_id:originalDoc.docId})).version,originalDoc.entityVersion)
    await upload("changed_unique_fixture")
    await page.getByRole("alertdialog").getByRole("button",{name:"Replace document",exact:true}).click()
    await expect.poll(async()=> (await call("get_canvas_entity",{entity_id:originalDoc.docId})).version,{timeout:15000}).toBe(originalDoc.entityVersion+1)
    assert.ok((await call("doc_search",{query:"changed_unique_fixture"})).results.length>0)
  })
  await run("access-revocation",async()=>{
    await go(other)
    const removed=await api(page,"members/remove",{board_id:board,user_id:viewer.identity.accountId})
    assert.equal(removed.status,200)
    await navigateStyled(other,origin+"/boards")
    await expect(other.getByRole("button",{name:"Create board",exact:true})).toBeVisible()
    await expect(other.getByRole("button",{name:/Persistent catalog rehearsal/})).toHaveCount(0)
    await other.getByRole("button",{name:"Toggle Sidebar",exact:true}).click()
    await expect(other.getByRole("button",{name:"Settings",exact:true})).toBeVisible()
    await expect(other.getByRole("button",{name:/Persistent catalog rehearsal/})).toHaveCount(0)
  })
  await run("ru-settings-and-document-escape",async()=>{
    const changed=await page.evaluate(async()=>{
      const endpoint="/patchboard-private/api/account/preferences"
      const previous=await fetch(endpoint).then(r=>r.json())
      const response=await fetch(endpoint,{method:"PATCH",headers:{"Content-Type":"application/json"},body:JSON.stringify({locale:"ru",expected_version:previous.version,request_id:crypto.randomUUID()})})
      return response.status
    })
    assert.equal(changed,200)
    await page.setViewportSize({width:430,height:800})
    await navigateStyled(page,origin+"/boards/"+board+"?root_id="+folderB)
    await page.getByRole("button",{name:"Настройки модели",exact:true}).click()
    for(const name of ["Общие","Веб-поиск","Интерпретатор кода","Документы","Провайдеры моделей"]){
      await page.getByRole("button",{name,exact:true}).click()
      await expect(page.getByRole("heading",{name,exact:true})).toBeVisible()
    }
    await expect(page.getByLabel("API-ключ провайдера")).toBeVisible()
    await capture("90-ru-mobile-settings",page)
    await page.getByRole("button",{name:"Готово",exact:true}).click()
    await page.setViewportSize({width:1440,height:900})
    const doc=(await call("doc_search",{query:"changed_unique_fixture"})).results[0]
    assert.ok(doc)
    await page.getByRole("button",{name:"Другие действия",exact:true}).click()
    await page.getByRole("menuitem",{name:/^Документ/}).click()
    const upload=page.getByRole("dialog",{name:"Загрузить документ"})
    await upload.locator('input[type=file]').setInputFiles({name:"replacement-proof.md",mimeType:"text/markdown",buffer:Buffer.from("must_not_commit_fixture")})
    await upload.getByRole("button",{name:"Загрузить и обработать",exact:true}).click()
    const confirm=page.getByRole("alertdialog",{name:"Заменить документ?"})
    await expect(confirm).toBeVisible()
    await expect(confirm.getByRole("button",{name:"Отмена",exact:true})).toBeVisible()
    await capture("92-ru-replacement-dialog",page)
    await page.keyboard.press("Escape")
    await expect(confirm).toHaveCount(0)
    assert.equal((await call("get_canvas_entity",{entity_id:doc.docId})).version,doc.entityVersion)
  })
  return results
}
