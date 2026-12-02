import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { navigateStyled } from "./styled-navigation.mjs";
import { safeException } from "./browser-diagnostics.mjs";

const provider="https://api.openai.com/v1/chat/completions";
const createPattern="**/patchboard-private/api/canvas/create-answer-diagram";
const resolvePattern="**/patchboard-private/api/canvas/resolve-answer-diagram";
const notice="Diagram not confirmed. Retry this action to check its status.";
const modelPlan={nodes:[{id:"a",title:"A",markdown:"first"},{id:"b",title:"B",markdown:"second"}],links:[{source:"a",target:"b",label:"relates"}]};
const command=(kind,parent_id=null)=>{
  const nodes=[{id:randomUUID(),title:"A",markdown:"first"},{id:randomUUID(),title:"B",markdown:"second"}];
  return {request_id:randomUUID(),kind,parent_id,nodes,
    links:[{id:randomUUID(),source_id:nodes[0].id,target_id:nodes[1].id,label:"relates"}]};
};
const ids=entities=>entities.map(e=>e.id).sort();
const reply=(route,delta)=>route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"});
const toolDelta=(name,args,index)=>({tool_calls:[{index:0,id:"diagram-"+index,type:"function",function:{name,arguments:JSON.stringify(args)}}]});
const canonicalPlan=c=>({kind:c.kind,nodes:c.nodes.map(({title,markdown})=>({title,markdown})),
  links:c.links.map(l=>({source:c.nodes.findIndex(n=>n.id===l.source_id),target:c.nodes.findIndex(n=>n.id===l.target_id),label:l.label}))});

export async function answerDiagramFollowupProof({owner,editor,origin,authorize,connect,success,api,diagnostics}){
  const page=owner.page,other=editor.page;
  const createBoard=async(title)=>{
    await navigateStyled(page,origin+"/boards");
    await expect(page.getByRole("button",{name:"Create board",exact:true})).toBeVisible({timeout:30000});
    const board=await api(page,"boards",{title});assert.equal(board.status,201);return board.body.board_id;
  };
  const connectBoard=async(board,scope="board:read board:write",label="Diagram acceptance")=>
    connect(await authorize(owner,board,scope,label));
  const open=async(board,folder=null)=>{
    await navigateStyled(page,origin+"/boards/"+board+(folder?"?root_id="+folder:""));
    await expect(page.getByRole("navigation",{name:"Breadcrumb",exact:true})).toBeVisible({timeout:30000});
  };
  const setupModel=async()=>{
    await page.getByRole("button",{name:"Model settings",exact:true}).click();
    await page.getByLabel("Model ID",{exact:true}).fill("fixture-model");
    await page.getByLabel("Provider API key").fill("synthetic-test-key");
    await page.getByRole("button",{name:"Done",exact:true}).click();
  };
  const send=async(question)=>{
    await page.getByLabel("Ask this board").fill(question);
    await page.getByRole("button",{name:"Send",exact:true}).click();
  };
  const action=kind=>page.locator("[data-assistant-answer]").getByRole("button",{name:kind,exact:true});
  const pending=async()=>page.evaluate(()=>{
    const keys=Object.keys(sessionStorage).filter(k=>k.startsWith("jazz-answer-diagram:v1:"));
    return keys.map(k=>JSON.parse(sessionStorage.getItem(k)));
  });
  const errors=[];
  // Playwright route callbacks must not throw outside the scenario's own
  // diagnostic boundary (which could lose evidence or leak an entire payload).
  const guarded=fn=>async route=>{
    try{await fn(route)}catch(error){errors.push(safeException(error));await route.abort().catch(()=>{});}
  };
  const results={};
  await diagnostics.step(page,"100 atomic diagram: OAuth MCP and native agent exact receipt",null,async()=>{
    const board=await createBoard("Fresh diagram parity fixture");
    const client=await connectBoard(board);
    const call=(name,args)=>client.callTool({name,arguments:{board_id:board,...args}}).then(success);
    const list=()=>call("list_canvas_entities",{limit:500}).then(r=>r.entities);
    try{
      assert.deepEqual(await list(),[]);
      assert.ok((await client.listTools()).tools.some(t=>t.name==="create_answer_diagram"));
      const input=command("Mapify");
      const first=await call("create_answer_diagram",input);
      assert.equal(first.replayed,false);
      assert.equal(first.entities.length,3);
      assert.deepEqual(ids(first.entities),ids([...input.nodes,...input.links]));
      const exact=await call("create_answer_diagram",input);
      assert.deepEqual(exact,{...first,replayed:true});
      const changed=await client.callTool({name:"create_answer_diagram",arguments:{board_id:board,...input,
        nodes:input.nodes.map((n,i)=>i?n:{...n,title:"Conflict"})}});
      assert.equal(changed.isError,true);assert.match(changed.content[0].text,/REQUEST_ID_CONFLICT/);
      const denied=await client.callTool({name:"create_answer_diagram",arguments:{...input,board_id:randomUUID()}});
      assert.equal(denied.isError,true);assert.match(denied.content[0].text,/BOARD_ACCESS_DENIED/);
      const entities=await list();
      assert.equal(entities.length,3);assert.deepEqual(ids(entities),ids(first.entities));
      const nodes=entities.filter(e=>e.kind==="node"),links=entities.filter(e=>e.kind==="link");
      assert.equal(nodes.length,2);assert.equal(links.length,1);
      const positions=nodes.map(e=>e.payload.properties.nodePosition.position);
      assert.ok(positions.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)));
      assert.notDeepEqual(positions[0],positions[1]);
      assert.equal(links[0].payload.source,input.nodes[0].id);
      assert.equal(links[0].payload.target,input.nodes[1].id);
      let turn=0;
      const script=guarded(async route=>{
        const body=route.request().postDataJSON();
        assert.ok(body.tools.some(t=>t.function.name==="create_answer_diagram"));
        let delta;
        if(turn===0)delta=toolDelta("list_canvas_entities",{limit:500},turn);
        else if(turn===1){
          assert.deepEqual(JSON.parse(body.messages.at(-1).content).entities,entities);
          delta=toolDelta("create_answer_diagram",input,turn);
        }else if(turn===2){
          assert.deepEqual(JSON.parse(body.messages.at(-1).content),exact);
          delta={content:"Atomic external diagram verified."};
        }else throw Error("Unexpected model turn");
        turn++;await reply(route,delta);
      });
      await page.route(provider,script);
      try{
        await open(board);await setupModel();await send("Verify existing diagram and replay its command");
        await expect(page.getByRole("log")).toContainText("Atomic external diagram verified.",{timeout:30000});
        assert.equal(turn,3);assert.deepEqual(errors,[]);
      }finally{await page.unroute(provider,script);}
      assert.deepEqual(await list(),entities);
      results.parity={entities:3,nodes:2,links:1,exactReplay:true,nativeMcpReceiptEqual:true,changedInputConflict:true,foreignBoardDenied:true};
      console.log("ATOMIC_DIAGRAM_MCP_PARITY_PASS",JSON.stringify(results.parity));
    }finally{await client.close();}
  });

  for(const kind of ["Mapify","Schemify"]){
    await diagnostics.step(page,"101 "+kind+" deleted target, timeout, confirm, replay elsewhere",null,async()=>{
      const board=await createBoard("Fresh "+kind+" recovery fixture");
      const client=await connectBoard(board);
      const call=(name,args)=>client.callTool({name,arguments:{board_id:board,...args}}).then(success);
      const list=()=>call("list_canvas_entities",{limit:500}).then(r=>r.entities);
      const folder=randomUUID();
      const planner=async route=>{
        const body=route.request().postDataJSON();
        const planning=body.tools.some(t=>t.function.name==="plan_answer_diagram");
        if(planning)plans++;
        await reply(route,planning?toolDelta("plan_answer_diagram",modelPlan,plans):{content:"Saved recovery answer."});
      };
      let plans=0;
      const providerRoute=guarded(planner);
      const commands=[],receipts=[],resolutions=[];
      let createMode="abort",resolveMode="normal";
      const interceptCreate=guarded(async route=>{
        const cmd=route.request().postDataJSON();commands.push(cmd);
        if(createMode==="abort"){await route.abort("failed");return;}
        const response=await route.fetch();
        assert.equal(response.status(),200);
        receipts.push(await response.json());
        if(createMode==="lost")await route.abort("failed");else await route.fulfill({response});
      });
      const interceptResolve=guarded(async route=>{
        const cmd=route.request().postDataJSON();
        if(resolveMode==="timeout"){resolutions.push({cmd,status:"timeout"});await route.abort("timedout");return;}
        const response=await route.fetch();assert.equal(response.status(),200);
        const result=await response.json();resolutions.push({cmd,...result});await route.fulfill({response});
      });
      const click=async()=>{
        await expect(action(kind)).toBeEnabled({timeout:20000});await action(kind).click();
      };
      const dialog=page.getByRole("dialog",{name:"Original diagram folder was deleted"});
      const samePending=async(cmd)=>{
        await expect.poll(pending,{timeout:10000}).toEqual([Object.fromEntries(Object.entries(cmd).filter(([k])=>k!=="board_id"))]);
      };
      try{
        await call("create_folder",{id:folder,title:"Empty pending folder",x:0,y:0,parent_id:null});
        const invitation=await api(page,"invite",{board_id:board,role:"editor"});
        assert.equal(invitation.status,201);
        await navigateStyled(other,origin+"/boards");
        assert.equal((await api(other,"join",{board_id:board,token:new URL(invitation.body.invite_url).searchParams.get("invite")})).status,200);
        await page.route(provider,providerRoute);
        await page.route(createPattern,interceptCreate);
        await page.route(resolvePattern,interceptResolve);
        await open(board,folder);await setupModel();await send("Plan recovery diagram");
        await expect(page.locator("[data-assistant-answer]")).toContainText("Saved recovery answer.",{timeout:20000});
        await click();await expect.poll(()=>commands.length).toBe(1);
        await expect(page.getByText(notice,{exact:true})).toBeVisible({timeout:20000});
        await samePending(commands[0]);assert.equal(plans,1);
        assert.equal(commands[0].parent_id,folder);
        assert.deepEqual((await list()).map(e=>e.id),[folder]);
        // Original folder still exists: resolve without creating or retargeting.
        await open(board);await click();
        await expect.poll(()=>resolutions.length).toBe(1);
        await expect(page.getByText("Original folder still exists. Retry in that folder.",{exact:true})).toBeVisible({timeout:20000});
        assert.equal(resolutions[0].status,"pending_original_folder");
        await samePending(commands[0]);assert.equal(commands.length,1);
        assert.equal((await api(other,"canvas/delete",{board_id:board,entity_id:folder,expected_version:1})).status,200);
        assert.deepEqual(await list(),[]);
        // Simulate an unavailable status endpoint. The old identity must survive.
        resolveMode="timeout";await click();
        await expect.poll(()=>resolutions.length).toBe(2);
        await expect(action(kind)).toBeEnabled({timeout:20000});
        await expect(dialog).toHaveCount(0);await samePending(commands[0]);
        assert.equal(commands.length,1);assert.equal(plans,1);
        resolveMode="normal";await click();
        await expect(dialog).toBeVisible({timeout:20000});
        assert.equal(resolutions.at(-1).status,"canceled");
        assert.deepEqual(resolutions.at(-1).cmd,commands[0]);
        // Cancel the UI choice, reload, and confirm only after another resolution.
        await dialog.getByRole("button",{name:"Cancel",exact:true}).click();
        await samePending(commands[0]);assert.deepEqual(await list(),[]);
        await open(board);await click();await expect(dialog).toBeVisible({timeout:20000});
        createMode="lost";
        await dialog.getByRole("button",{name:"Create in current folder",exact:true}).click();
        await expect.poll(()=>commands.length,{timeout:20000}).toBe(2);
        await expect.poll(()=>receipts.length,{timeout:20000}).toBe(1);
        await expect(action(kind)).toBeEnabled({timeout:20000});
        assert.equal(commands[1].parent_id,null);
        assert.notEqual(commands[1].request_id,commands[0].request_id);
        assert.deepEqual(canonicalPlan(commands[1]),canonicalPlan(commands[0]));
        await samePending(commands[1]);
        const committed=await list();assert.equal(committed.length,3);
        assert.deepEqual(ids(committed),ids(receipts[0].entities));
        assert.ok(committed.every(e=>e.payload.parentId==null));
        // A late submission of the fenced original must never create a second graph.
        const late=await client.callTool({name:"create_answer_diagram",arguments:commands[0]});
        assert.equal(late.isError,true);assert.match(late.content[0].text,/DIAGRAM_REQUEST_CANCELED/);
        createMode="pass";await open(board);await click();
        await expect.poll(()=>receipts.length,{timeout:20000}).toBe(2);
        await expect(page.getByText("Answer added to board",{exact:true})).toBeVisible({timeout:20000});
        assert.deepEqual(commands[2],commands[1]);
        assert.deepEqual(receipts[1],{...receipts[0],replayed:true});
        assert.deepEqual(await list(),committed);assert.deepEqual(await pending(),[]);assert.equal(plans,1);

        // A separate intentional transform commits in an existing folder,
        // loses its response, then resolves from root without duplicating.
        const second=randomUUID();
        await call("create_folder",{id:second,title:"Committed elsewhere",x:0,y:0,parent_id:null});
        await open(board,second);await setupModel();
        createMode="lost";await click();
        await expect.poll(()=>receipts.length,{timeout:20000}).toBe(3);
        await expect(action(kind)).toBeEnabled({timeout:20000});
        const elsewhere=await list();assert.equal(elsewhere.length,7);
        const old=commands[3];assert.equal(old.parent_id,second);await samePending(old);
        await open(board);await click();
        await expect(page.getByText("Original diagram creation confirmed",{exact:true})).toBeVisible({timeout:20000});
        assert.equal(resolutions.at(-1).status,"committed");
        assert.deepEqual(resolutions.at(-1).receipt,{...receipts[2],replayed:true});
        assert.equal(commands.length,4);assert.deepEqual(await list(),elsewhere);
        assert.deepEqual(await pending(),[]);assert.equal(plans,2);assert.deepEqual(errors,[]);
        results[kind]={existingFolderKept:true,timeoutKeptRequest:true,deletedFolderFenced:true,explicitConfirmAfterReload:true,
          replacementReplay:true,lateOriginalDenied:true,committedElsewhereResolved:true,noExtraModelCall:true};
        console.log("DIAGRAM_FOLDER_RECOVERY_PASS",kind,JSON.stringify(results[kind]));
      }finally{
        await page.unroute(provider,providerRoute);await page.unroute(createPattern,interceptCreate);
        await page.unroute(resolvePattern,interceptResolve);await client.close();
      }
    });
  }
  return results;
}
