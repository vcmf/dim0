import assert from "node:assert/strict";
import { expect } from "@playwright/test";
import { safeException } from "./browser-diagnostics.mjs";
import { navigateStyled } from "./styled-navigation.mjs";

/** Exercise the real native agent tool and the external OAuth MCP adapter on
 * the same immutable 501-ID fixture, not just their common service function.
 */
export async function canvasPaginationProof({owner,board,origin,expectedIds,authorize,connect,success}){
  const page=owner.page,client=await connect(await authorize(owner,board,"board:read","Canvas pagination rehearsal"));
  const call=args=>client.callTool({name:"list_canvas_entities",arguments:{board_id:board,...args}}).then(success);
  const externalTool=(await client.listTools()).tools.find(t=>t.name==="list_canvas_entities");
  assert.match(externalTool.description,/next_offset until null/);
  const cases=[{}, {limit:500}, {offset:500,limit:500}];
  const pages=await Promise.all(cases.map(call));
  const check=(values)=>{
    assert.deepEqual(values.map(p=>p.entities.length),[100,500,1]);
    assert.deepEqual(values.map(p=>p.next_offset),[100,500,null]);
    assert.ok(values.every(p=>p.board_id===board));
    const full=[...values[1].entities,...values[2].entities].map(e=>e.id);
    assert.equal(new Set(full).size,501);
    assert.deepEqual([...full].sort(),[...expectedIds].sort());
    assert.deepEqual(values[0].entities,values[1].entities.slice(0,100));
    return full;
  };
  const expected=check(pages);
  // Also exercise a complete default-page walk, with no concurrent mutations.
  const walked=[];
  let offset=0;
  do{
    const result=await call({offset});
    walked.push(...result.entities.map(e=>e.id));
    if(result.next_offset===null)break;
    assert.ok(result.next_offset>offset);
    offset=result.next_offset;
  }while(walked.length<=501);
  assert.deepEqual(walked,expected);
  let turn=0;
  const native=[],modelPages=[],errors=[];
  const provider="https://api.openai.com/v1/chat/completions";
  const pagePattern="**/patchboard-private/api/canvas/page?**";
  const observeNative=async route=>{
    try{
      const response=await route.fetch();
      assert.equal(response.status(),200);
      native.push(await response.json());
      await route.fulfill({response});
    }catch(error){errors.push(safeException(error));await route.abort().catch(()=>{});}
  };
  const script=async route=>{
    try{
    const body=route.request().postDataJSON();
    const tool=body.tools.find(t=>t.function.name==="list_canvas_entities");
    assert.match(tool.function.description,/next_offset until null/);
    if(turn>0){
      const result=JSON.parse(body.messages.at(-1).content);
      const expected=pages[turn-1];
      assert.equal(result.board_id,expected.board_id);
      assert.equal(result.next_offset,expected.next_offset);
      const ids=result.projection==="ids_only"?result.entity_ids:result.entities.map(e=>e.id);
      assert.deepEqual(ids,expected.entities.map(e=>e.id),"Every ID and continuation must reach the model");
      modelPages.push({ids,next_offset:result.next_offset});
    }
    const args=cases[turn++];
    const delta=args?{tool_calls:[{index:0,id:"page-"+turn,type:"function",function:{name:"list_canvas_entities",arguments:JSON.stringify(args)}}]}:{content:"501-ID page verification complete."};
    await route.fulfill({contentType:"text/event-stream",body:"data: "+JSON.stringify({choices:[{delta}]})+"\n\ndata: [DONE]\n\n"});
    }catch(error){errors.push(safeException(error));await route.fulfill({status:400,contentType:"application/json",body:JSON.stringify({error:{message:"Fixture assertion failed"}})});}
  };
  await page.route(pagePattern,observeNative);
  await page.route(provider,script);
  try{
    await navigateStyled(page,origin+"/boards/"+board);
    await expect(page.getByRole("navigation",{name:"Breadcrumb",exact:true})).toBeVisible({timeout:30000});
    await page.getByRole("button",{name:"Model settings",exact:true}).click();
    await page.getByLabel("Model ID",{exact:true}).fill("fixture-model");
    await page.getByLabel("Provider API key").fill("synthetic-test-key");
    await page.getByRole("button",{name:"Done",exact:true}).click();
    await page.getByLabel("Ask this board").fill("Read every object by exhausting the pages.");
    await page.getByRole("button",{name:"Send",exact:true}).click();
    await expect(page.getByRole("log")).toContainText("501-ID page verification complete.",{timeout:60000});
    assert.deepEqual(errors,[]);
    assert.equal(turn,4);
    assert.deepEqual(check(native),expected);
    assert.deepEqual(native,pages,"Native REST responses and MCP pages must match exactly");
    assert.equal(modelPages.length,3);
    assert.deepEqual([...modelPages[1].ids,...modelPages[2].ids],expected);
    const result={fixture:501,defaultFirst:100,explicitFirst:500,final:1,nextOffset:null,uniqueIds:501,completeDefaultWalk:true,nativeMcpExactPages:true,modelReceivedAllIdsAndContinuation:true};
    console.log("CANVAS_PAGINATION_PASS",JSON.stringify(result));
    return result;
  }finally{await page.unroute(provider,script);await page.unroute(pagePattern,observeNative);await client.close();}
}
