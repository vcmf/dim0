import assert from "node:assert/strict";
import {expect} from "@playwright/test";
import {join} from "node:path";
import {navigateStyled} from "./styled-navigation.mjs";

export async function sprintWorkspaceProof({browser,owner,board,origin,api,save,evidence}) {
  const results=[], options={timeout:20000}, page=owner.page, url=origin+"/boards/"+board;
  const hit=locator=>locator.evaluate(el=>{
    const r=el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
  });
  const clickHit=async locator=>{
    await expect(locator).toBeVisible(options);
    await locator.scrollIntoViewIfNeeded();
    await expect.poll(()=>hit(locator),options).toBe(true);
    await locator.click();
  };
  const sidebar=()=>page.getByRole("button",{name:"Toggle Sidebar",exact:true});
  const picker=()=>page.getByRole("button",{name:"Theme and mode",exact:true});
  for(const [width,height] of [[1192,756],[430,840]]){
    await page.setViewportSize({width,height});
    await navigateStyled(page,url);
    await clickHit(sidebar());
    await clickHit(picker());
    const menu=page.locator('[data-slot="dropdown-menu-content"]').filter({hasText:"Theme"});
    await expect(menu).toBeVisible(options);
    const before=await page.locator("html").getAttribute("data-theme");
    const theme=before==="matcha"?"Parchment":"Matcha";
    const item=menu.getByRole("menuitem",{name:theme,exact:true});
    await expect.poll(()=>hit(item),options).toBe(true);
    const layers=await menu.evaluate(el=>({menu:Number(getComputedStyle(el).zIndex),wrapper:Number(getComputedStyle(el.parentElement).zIndex)}));
    assert.ok(layers.menu>=70 && layers.wrapper>=70);
    await page.screenshot({path:join(evidence,"sprint-theme-"+width+".png"),animations:"disabled"});
    await item.click();
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme.toLowerCase(),options);
    for(const mode of ["Dark","Light","System"]){
      await clickHit(picker());
      await clickHit(menu.getByRole("menuitem",{name:mode,exact:true}));
      if(mode!=="System")await expect(page.locator("html")).toHaveAttribute("data-mode",mode.toLowerCase(),options);
      assert.equal(await page.evaluate(()=>JSON.parse(localStorage.getItem("topix-ui-theme")).mode),mode.toLowerCase());
    }
    await page.getByRole("button",{name:"Close sidebar",exact:true}).click();
    await navigateStyled(page,url);
    await expect(page.locator("html")).toHaveAttribute("data-theme",theme.toLowerCase(),options);
    const slides=page.getByRole("button",{name:"Slides",exact:true});
    await clickHit(slides);
    const panel=page.locator('[data-slot="sheet-content"]').filter({hasText:"Add Slide"});
    const add=panel.getByRole("button",{name:"Add Slide",exact:true});
    const present=panel.getByRole("button",{name:"Present",exact:true});
    await expect.poll(()=>hit(add),options).toBe(true);
    await page.screenshot({path:join(evidence,"sprint-slides-"+width+".png"),animations:"disabled"});
    await clickHit(add);
    await expect(present).toBeEnabled(options);
    await clickHit(present);
    const stop=page.getByRole("button",{name:"Stop presenting",exact:true});
    await clickHit(stop);
    await clickHit(slides);
    await clickHit(panel.getByRole("button",{name:"Close slides panel",exact:true}));
    await expect(panel).toBeHidden(options);
    assert.equal((await api(page,"me")).body.signedIn,true);
    await navigateStyled(page,url);
    await clickHit(slides);
    await expect(panel.getByRole("button",{name:"Present",exact:true})).toBeEnabled(options);
    await clickHit(panel.getByRole("button",{name:"Close slides panel",exact:true}));
    results.push({width,theme:"PASS",slides:"PASS",sessionPreserved:true,themePersisted:true});
    await save("sprint-workspace-progress",results);
    console.log("SPRINT_OVERLAYS_PASS",width);
  }
  const guest=await browser.newContext({viewport:{width:1192,height:756},ignoreHTTPSErrors:true,serviceWorkers:"block"});
  try {
    const local=await guest.newPage(), group=local.getByRole("list",{name:"On this device"});
    await navigateStyled(local,origin+"/");
    await expect(group).toBeVisible(options);
    assert.equal((await api(local,"me")).body.signedIn,false);
    await group.getByText("New Board",{exact:true}).click();
    await expect(local).toHaveURL(/\/local\/.+/,options);
    const localUrl=local.url(),localId=new URL(localUrl).pathname.split("/")[2],title="Sprint device board";
    await navigateStyled(local,origin+"/local");
    await group.getByRole("heading",{name:"Untitled board"}).dispatchEvent("dblclick");
    await group.getByRole("textbox").fill(title);
    await group.getByRole("textbox").press("Enter");
    await expect(group.getByText(title,{exact:true})).toBeVisible(options);
    await local.route("**/patchboard-private/api/**",r=>r.abort());
    await navigateStyled(local,origin+"/local");
    await group.getByText(title,{exact:true}).click();
    await expect(local).toHaveURL(localUrl,options);
    await expect(local.getByRole("navigation",{name:"Breadcrumb"}).getByText(title,{exact:true})).toBeVisible(options);
    await local.unroute("**/patchboard-private/api/**");
    for(const mode of ["signin","signup"]){
      await navigateStyled(local,origin+"/"+mode);
      await local.getByRole("link",{name:"Back to local boards",exact:true}).click();
      await expect(group.getByText(title,{exact:true})).toBeVisible(options);
    }
    const cdp=await guest.newCDPSession(local);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator",{options:{protocol:"ctap2",transport:"internal",hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
    await navigateStyled(local,origin+"/signup");
    await local.getByRole("button",{name:"Create account with passkey",exact:true}).click();
    await expect(local).toHaveURL(origin+"/boards",options);
    const identity=(await api(local,"me")).body;
    assert.ok(identity.signedIn);
    await expect(group.getByText(title,{exact:true})).toBeVisible(options);
    const directory=(await api(local,"boards")).body;
    assert.ok(directory.boards.every(entry=>entry.board_id!==localId),"Device board was implicitly uploaded");
    await group.getByText(title,{exact:true}).click();
    await expect(local).toHaveURL(localUrl,options);
    await local.setViewportSize({width:430,height:840});
    await local.getByRole("button",{name:"Toggle Sidebar",exact:true}).click();
    await expect(local.getByText(identity.name,{exact:true})).toBeVisible(options);
    await expect(local.getByRole("button",{name:"Settings",exact:true})).toBeVisible(options);
    await expect(local.getByRole("button",{name:"Sign out",exact:true})).toBeVisible(options);
    await local.screenshot({path:join(evidence,"sprint-signed-local-430.png"),animations:"disabled"});
    await local.getByRole("button",{name:"Settings",exact:true}).click();
    await expect(local).toHaveURL(origin+"/settings",options);
    await navigateStyled(local,localUrl);
    await local.getByRole("button",{name:"Toggle Sidebar",exact:true}).click();
    await local.getByRole("button",{name:"Sign out",exact:true}).click();
    await expect(local).toHaveURL(origin+"/signin",options);
    await local.getByRole("link",{name:"Back to local boards",exact:true}).click();
    await expect(group.getByText(title,{exact:true})).toBeVisible(options);
    assert.equal((await api(local,"me")).body.signedIn,false);
    results.push({guestEntry:true,serviceOutageLocalReopen:true,passkeySignIn:true,sameBoard:localId,deviceOnly:true,signedLocalSettings:true,signOutPreserved:true});
    await save("sprint-workspace-progress",results);
    console.log("SPRINT_LOCAL_WORKSPACE_PASS",localId);
  }finally{await guest.close();}
  return results;
}
