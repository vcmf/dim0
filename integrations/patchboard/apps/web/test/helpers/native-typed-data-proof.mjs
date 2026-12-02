import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {expect} from "@playwright/test";

/** Existing disposable loopback typed profile only; no production gate change. */
export async function nativeTypedDataProof({board,owner,origin,authorize,connect,success,api}){
  const page=owner.page;
  const old=await connect(await authorize(owner,board,"board:read board:write","No table consent"));
  assert.ok(!(await old.listTools()).tools.some(t=>t.name==="call-api-write"));
  const client=await connect(await authorize(owner,board,"board:read board:write table:create","Typed assistant QA"));
  const names=(await client.listTools()).tools.map(t=>t.name);
  for(const name of ["add_text_row","call-api-write","patch_typed_record","read_typed_view"])assert.ok(names.includes(name),name);
  await page.goto(origin+"/boards/"+board);
  const capabilities=await api(page,"records/assistant-capabilities?board_id="+board);
  assert.deepEqual(capabilities,{status:200,body:{tableCreate:true,rowCreate:true,patchMode:"qa",sharedView:true,profile:"qa-typed"}});
  const create={request_id:randomUUID(),name:"Assistant catalog",primary_field_name:"Title",default_view_name:"All rows"};
  const requestId=randomUUID();
  let created,row,share,edit,link,add;
  const call=(name,args)=>client.callTool({name,arguments:args}).then(success);
  let turn=0;
  let secret;
  const respond=async(route,delta)=>route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"});
  const tool=(name,args)=>({tool_calls:[{index:0,id:"typed-"+turn,type:"function",function:{name,arguments:JSON.stringify(args)}}]});
  await page.route("https://api.openai.com/v1/chat/completions",async route=>{
    const model=route.request().postDataJSON();
    const tools=model.tools.map(t=>t.function.name);
    for(const name of ["add_text_row","create_table","patch_typed_record","read_typed_view"])assert.ok(tools.includes(name));
    assert.ok(!JSON.stringify(model.tools).includes("share_token"));
    if(secret)assert.ok(!JSON.stringify(model).includes(secret),"view credential must not reach model");
    let delta;
    if(turn===0){
      delta=tool("create_table",create);
    }else if(turn===1){
      assert.equal(JSON.parse(model.messages.at(-1).content).error,"user_declined");
      assert.deepEqual((await api(page,"records/views?board_id="+board)).body,{views:[]});
      delta={content:"Table creation declined."};
    }else if(turn===2){
      delta=tool("create_table",create);
    }else if(turn===3){
      created=JSON.parse(model.messages.at(-1).content);
      assert.equal(created.operation,"dataset.create.v1");
      assert.deepEqual(await call("call-api-write",{operation:"dataset.create.v1",input:{board_id:board,...create}}),{...created,replayed:true});
      add={dataset_id:created.datasetId,request_id:randomUUID(),schema_version:created.schemaVersion,field_id:created.fieldId,value:"Initial row"};
      delta=tool("add_text_row",add);
    }else if(turn===4){
      row=JSON.parse(model.messages.at(-1).content);
      assert.equal(row.version,1);assert.equal(row.replayed,false);
      assert.deepEqual(await call("add_text_row",{board_id:board,...add}),{...row,replayed:true});
      const conflict=await client.callTool({name:"add_text_row",arguments:{board_id:board,...add,value:"Changed request"}});
      assert.equal(conflict.isError,true);assert.match(conflict.content[0].text,/REQUEST_ID_CONFLICT/);
      const shared=await api(page,"records/views/share",{board_id:board,dataset_id:created.datasetId,view_id:created.defaultViewId});
      assert.equal(shared.status,201);share=shared.body;secret=share.shareToken;
      const initialView=await call("read_typed_view",{board_id:board,dataset_id:created.datasetId,view_id:created.defaultViewId,page_size:20,share_token:secret});
      assert.deepEqual(initialView.rows,[{id:row.recordId,version:1,cells:{[created.fieldId]:"Initial row"}}]);
      edit={dataset_id:created.datasetId,record_id:row.recordId,schema_version:created.schemaVersion,expected_version:row.version,request_id:requestId,set:{[created.fieldId]:"Edited in chat"}};
      delta={content:"Table created."};
    }else if(turn===5){
      assert.ok(model.messages.at(-1).content.includes(created.defaultViewId));
      delta=tool("patch_typed_record",edit);
    }else if(turn===6){
      const patched=JSON.parse(model.messages.at(-1).content);
      assert.equal(patched.recordId,row.recordId);assert.equal(patched.version,2);assert.equal(patched.cells[created.fieldId],"Edited in chat");
      assert.deepEqual(await call("patch_typed_record",{board_id:board,...edit}),{...patched,replayed:true});
      const query={board_id:board,dataset_id:created.datasetId,view_id:created.defaultViewId,page_size:20,share_token:secret};
      const read=await call("read_typed_view",query);
      assert.deepEqual(read.rows,[{id:row.recordId,version:2,cells:{[created.fieldId]:"Edited in chat"}}]);
      const reverse=await call("patch_typed_record",{board_id:board,...edit,expected_version:2,request_id:randomUUID(),set:{[created.fieldId]:"Edited through MCP"}});
      assert.equal(reverse.version,3);
      delta=tool("read_typed_view",{dataset_id:created.datasetId,view_id:created.defaultViewId,page_size:20});
    }else if(turn===7){
      const native=JSON.parse(model.messages.at(-1).content);
      const external=await call("read_typed_view",{board_id:board,dataset_id:created.datasetId,view_id:created.defaultViewId,page_size:20,share_token:secret});
      assert.deepEqual(native,external);
      assert.deepEqual(native.rows,[{id:row.recordId,version:3,cells:{[created.fieldId]:"Edited through MCP"}}]);
      delta={content:"Typed data parity complete."};
    }else throw Error("Unexpected typed assistant turn");
    turn++;await respond(route,delta);
  });
  await page.getByRole("button",{name:"Model settings",exact:true}).click();
  await page.getByLabel("Model ID",{exact:true}).fill("fixture-model");
  await page.getByLabel("Provider API key").fill("synthetic-test-key");
  await page.getByRole("button",{name:"Done",exact:true}).click();
  const submit=async question=>{
    await page.getByLabel("Ask this board").fill(question);
    await page.getByRole("button",{name:"Send",exact:true}).click();
  };
  await submit("Create a table");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await page.getByRole("button",{name:"Don't allow",exact:true}).click();
  await expect(page.getByRole("log")).toContainText("Table creation declined.");
  await submit("Please create the table now");
  await expect(page.getByRole("alertdialog")).toBeVisible();
  await expect(page.getByRole("alertdialog")).toContainText("Assistant catalog");
  await page.getByRole("button",{name:"Allow once",exact:true}).click();
  await expect(page.getByRole("log")).toContainText("Table created.");
  assert.equal(turn,5);
  link=origin+"/shared-view/"+board+"/"+created.datasetId+"/"+created.defaultViewId+"#share="+secret;
  await page.getByRole("button",{name:"Model settings",exact:true}).click();
  await page.getByLabel("Shared view link (not sent to model)").fill(link);
  await page.getByRole("button",{name:"Done",exact:true}).click();
  await submit("Edit the row and read the authorized view");
  await expect(page.getByRole("log")).toContainText("Typed data parity complete.");
  assert.equal(turn,8);
  // Inspect the persisted local transcript without logging it or the credential.
  const storedSecret=await page.evaluate(async token=>{
    const names=await indexedDB.databases();
    for(const {name} of names){
      if(!name)continue;
      const db=await new Promise((ok,no)=>{const r=indexedDB.open(name);r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
      try{
        for(const store of db.objectStoreNames){
          const rows=await new Promise((ok,no)=>{const r=db.transaction(store).objectStore(store).getAll();r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)});
          if(JSON.stringify(rows).includes(token))return true;
        }
      }finally{db.close()}
    }
    return false;
  },secret);
  assert.equal(storedSecret,false);
  await page.reload();
  await page.getByRole("button",{name:"Model settings",exact:true}).click();
  await expect(page.getByLabel("Shared view link (not sent to model)")).toHaveValue("");
  const persisted=await api(page,"records/record?"+new URLSearchParams({board_id:board,dataset_id:created.datasetId,record_id:row.recordId}));
  assert.equal(persisted.status,200);assert.equal(persisted.body.version,3);
  assert.equal(persisted.body.cells[created.fieldId],"Edited through MCP");
  console.log("NATIVE_TYPED_DATA_PARITY_PASS",JSON.stringify({profile:"disposable QA typed loopback",tableApproval:true,oldGrantDenied:true,tableReplay:true,rowCreateReplay:true,singleRowVersion1:true,recordVersion:3,viewExact:true,credentialAbsentFromModelAndStorage:true,reload:true}));
}
