import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {join} from "node:path";
import {expect} from "@playwright/test";
import {navigateStyled} from "./styled-navigation.mjs";

export async function runnableFormatProof({owner,board,origin,authorize,connect,success,save,evidence}) {
  const page=owner.page, opt={timeout:30000};
  const client=await connect(await authorize(owner,board,"board:read board:write","Runnable interaction QA"));
  const call=async(name,args)=>success(await client.callTool({name,arguments:{board_id:board,...args}}));
  const folder=randomUUID(),mini=randomUUID(),applet=randomUUID(),note=randomUUID(),marker=randomUUID();
  const style=type=>({type,angle:0,groupIds:[],fillStyle:"solid",strokeColor:"#94a3b8",strokeWidth:1.5,strokeStyle:"solid",backgroundColor:"#ffffff",roughness:0,roundness:1,opacity:100,fontFamily:"sans-serif",fontSize:"M",textAlign:"left",textColor:"#172033",textStyle:"normal"});
  const create=(id,title,body,type,x,y,w,h)=>call("create_canvas_entity",{kind:"node",payload:{id,type:"note",version:1,graphUid:board,parentId:folder,label:{markdown:title},content:{markdown:body},properties:{nodePosition:{type:"position",position:{x,y}},nodeSize:{type:"size",size:{width:w,height:h}},nodeZIndex:{type:"number",number:0}},style:style(type)}});
  try {
    await call("create_folder",{id:folder,title:"Interaction QA folder",x:0,y:0,parent_id:null});
    await create(mini,"Wide legacy test app",'function Widget(){const [count,setCount]=React.useState(0);return <div style={{width:"100%",minHeight:350,display:"flex",flexDirection:"column",justifyContent:"center",alignItems:"flex-start"}}><button aria-label="Legacy left control" style={{width:30,height:30}} onClick={()=>setCount(count+1)}>+</button><div>Legacy count: {count}</div></div>}',"mini-app",0,0,980,480);
    await create(applet,"Declarative test app",'<Widget state={{ count: 0 }}><div><Button onClick={set("count", count + 1)}>Applet left control</Button><div>Applet count: {count}</div></div></Widget>',"applet",0,650,460,340);
    await create(note,"Ordinary note","Formatting remains available","rectangle",1200,0,240,130);
    await create(marker,"Fit marker","marker","rectangle",10,490,40,20);
    const url=origin+"/boards/"+board+"?root_id="+folder;
    const toggle=page.getByRole("button",{name:"Format selected app",exact:true});
    const inspector=page.locator('div[class*="left-3 top-1/2 z-50"]').filter({has:page.getByText("Border color",{exact:true})});
    const frame=page.getByTestId("mini-app-iframe");
    const clickToggle=async()=>{
      await toggle.scrollIntoViewIfNeeded();
      await toggle.click();
    };
    const physicalClick=async(locator,iframe=false)=>{
      await expect(locator).toBeVisible(opt);
      const box=await locator.boundingBox(); assert.ok(box);
      const x=box.x+box.width/2,y=box.y+box.height/2;
      if(iframe)assert.equal(await page.evaluate(({x,y})=>document.elementFromPoint(x,y)?.tagName,{x,y}),"IFRAME","Outer overlay blocked iframe");
      await page.mouse.click(x,y);
      return {x,y};
    };
    const result=[];
    for(const [width,height] of [[1192,756],[430,840]]){
      await page.setViewportSize({width,height});
      await navigateStyled(page,url+"&center="+mini+","+marker);
      await expect(frame).toHaveCount(1,opt);
      const inner=page.frameLocator('[data-testid="mini-app-iframe"]');
      const button=inner.getByRole("button",{name:"Legacy left control",exact:true});
      await expect(button).toBeVisible(opt);
      await expect(toggle).toHaveAttribute("aria-pressed","false",opt);
      await expect(inspector).toHaveCount(0,opt);
      await clickToggle();
      await expect(toggle).toHaveAttribute("aria-pressed","true",opt);
      await expect(inspector).toBeVisible(opt);
      const oldOverlay=await inspector.boundingBox(); assert.ok(oldOverlay);
      await clickToggle();
      await expect(inspector).toHaveCount(0,opt);
      const pos=await physicalClick(button,true);
      assert.ok(pos.x>=oldOverlay.x&&pos.x<=oldOverlay.x+oldOverlay.width&&pos.y>=oldOverlay.y&&pos.y<=oldOverlay.y+oldOverlay.height, "Control must be inside the old inspector footprint: "+JSON.stringify({pos,oldOverlay}));
      await expect(inner.getByText("Legacy count: 1",{exact:true})).toBeVisible(opt);
      await page.screenshot({path:join(evidence,"runnable-pointer-"+width+".png"),animations:"disabled"});
      await navigateStyled(page,origin+"/boards/"+board);
      await navigateStyled(page,url+"&center="+applet);
      const appButton=page.getByRole("button",{name:"Applet left control",exact:true});
      await expect(appButton).toBeVisible(opt);
      await expect(toggle).toHaveAttribute("aria-pressed","false",opt);
      await physicalClick(appButton);
      await expect(page.getByText("Applet count: 1",{exact:true})).toBeVisible(opt);
      await navigateStyled(page,url+"&center="+note);
      await expect(toggle).toHaveCount(0,opt);
      await expect(inspector).toBeVisible(opt);
      result.push({width,legacyPointer:pos,oldInspectorFootprint:oldOverlay,legacyClick:true,formatToggle:true,appletClick:true,ordinaryFormatting:true,folderNavigation:true});
      await save("runnable-format-result",result);
      console.log("RUNNABLE_FORMAT_PASS",width);
    }
  } finally {await client.close();}
}
