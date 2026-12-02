import { expect } from "@playwright/test";

/** A read-only native route is not ready until the built CSS loaded. The local
 * TLS fixture occasionally drops a stylesheet (also seen at signup). Never
 * retry a mutating interaction or consent submission.
 */
export async function navigateStyled(page,url){
  const styled=()=>page.evaluate(()=>{
    const links=Array.from(document.querySelectorAll('link[rel="stylesheet"]'));
    return links.some(link=>new URL(link.href).pathname.includes("/assets/index-")) &&
      links.every(link=>{try{return !!link.sheet&&link.sheet.cssRules.length>0;}catch{return false;}});
  });
  for(let attempt=0;attempt<3;attempt++){
    await page.goto(url,{waitUntil:"load"});
    try{await expect.poll(styled,{timeout:5000}).toBe(true);return;}
    catch(error){
      if(attempt===2)throw error;
      console.log("BROWSER_READ_ONLY_STYLESHEET_RETRY");
    }
  }
}
