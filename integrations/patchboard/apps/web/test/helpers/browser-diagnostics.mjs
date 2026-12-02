/** Diagnostic-only recorder for isolated synthetic browser fixtures.
 * Never persist raw request URLs, headers, bodies, browser traces or storage. */
import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";

const safeSegments=new Set(("patchboard-private api auth account me preferences signup signin boards board canvas create update delete patch members role invites invite invitation invitations accept review records editable-views editable-view-query rows tables views owner-query query share shares health passkey generate-register-options verify-registration generate-authenticate-options verify-authentication registration-intent get-session sign-out sign-in sign-up session jazz assets favicon.ico manifest.webmanifest").split(" "));

/** Keep known route components and build asset names; redact all opaque path components. */
export function safeRequestPath(value){
  try{
    const url=new URL(value);
    if(url.protocol!=="http:"&&url.protocol!=="https:")return "[non-http]";
    return url.pathname.split("/").map((part,i,parts)=>
      !part||safeSegments.has(part)||(parts[i-1]==="assets"&&/^[\w.-]+\.(?:js|css|woff2?|png|svg|webp)$/.test(part))
        ?part:"[redacted]").join("/");
  }catch{return "[unknown]";}
}

/** Preserve Playwright actionability messages, not DOM attributes or supplied values. */
const redactDiagnosticLine=line=>/\b(?:request body|response body|postData|authorization|cookie|credentials?|password|token|secret|challenge|assertion)\s*[:=]/i.test(line)?"[redacted diagnostic line]":line
    .replace(/<[^>]*>.*?<\/[^>]+>/g,"[element]")
    .replace(/<[^>]*>/g,"[element]")
    .replace(/https?:\/\/[^\s"'<>]+/g,"[url]")
    .replace(/(["'\x60])(?:\\.|(?!\1).)*?\1/g,"[value]")
    .replace(/(?:authorization|cookie|credential|password|token|secret|challenge|assertion|postData|request body|response body)\s*[:=].*/gi,"[redacted]")
    .replace(/\bBearer\s+[^\s,;]+/gi,"Bearer [redacted]")
    .replace(/\?[^\s]+/g,"[query]")
    .replace(/[A-Za-z0-9_=-]{16,}/g,"[redacted]");

export function safeCallLog(error){
  const raw=String(error?.message??"").replace(/\x1b\[[0-9;]*m/g,"");
  const lines=raw.split("\n");
  const call=lines.findIndex(line=>line.trim()==="Call log:");
  const first=/^(?:locator|page|expect)\.[\w.]+: Timeout \d+ms exceeded\.?$/.test(lines[0])
    ?lines[0]:"Browser interaction failed";

  return [first,...(call<0?[]:lines.slice(call).map(redactDiagnosticLine))].join("\n");
}

/** Preserve the original setup failure type and bounded sanitized message/frames.
 * Frames carry source locations only; no raw stack values or request data.
 */
export function safeException(error){
  const message=String(error?.message??"").replace(/\x1b\[[0-9;]*m/g,"").split("\n").slice(0,8)
    .map(redactDiagnosticLine).join("\n").slice(0,1200);
  const stack=String(error?.stack??"").split("\n").flatMap(line=>{
    if(!/^\s*at /.test(line))return [];
    const match=line.match(/([\w.-]+\.(?:mjs|cjs|js|ts)):(\d+):(\d+)\)?$/);
    return match?[match[1]+":"+match[2]+":"+match[3]]:[];
  }).slice(0,12);
  return {type:safeErrorName(error),message,stack};
}

const screenshotMask="input, textarea, a[href], [contenteditable=true], pre, code";
const safeErrorName=error=>["TimeoutError","AssertionError","Error","TypeError","RangeError","ReferenceError","SyntaxError","ZodError","WriteWaitTimeoutError","PersistedWriteRejectedError"].includes(error?.name)?error.name:"Error";

/** A bounded per-run request history and per-interaction failure evidence. */
export async function createBrowserDiagnostics(directory){
  await mkdir(directory,{recursive:true,mode:0o700});
  const pages=new Map(),history=[],steps=[],seen=new WeakSet();
  const write=(name,data)=>writeFile(join(directory,name+".json"),JSON.stringify(data,null,2),{mode:0o600});
  let sequence=0,stepWrites=Promise.resolve();
  const writeSteps=()=>{
    const snapshot=structuredClone(steps);
    const next=stepWrites.then(()=>write("steps",snapshot));
    stepWrites=next.catch(()=>console.error("BROWSER_DIAGNOSTIC_WRITE_FAILED"));
    return stepWrites;
  };
  await writeSteps();
  function watch(page,role,origin){
    pages.set(page,role);
    const pending=new WeakMap();
    page.on("request",request=>{
      const entry={role,method:request.method(),path:origin&&new URL(request.url()).origin!==origin?"[external or non-http]":safeRequestPath(request.url()),
        resourceType:request.resourceType(),startedAt:new Date().toISOString(),status:null,state:"pending"};
      const start=performance.now();
      pending.set(request,{entry,start});history.push(entry);
      if(history.length>200)history.shift();
    });
    page.on("response",response=>{
      const item=pending.get(response.request());
      if(item){item.entry.status=response.status();item.entry.responseMs=Math.round(performance.now()-item.start);}
    });
    const finish=(request,state)=>{
      const item=pending.get(request);if(!item)return;
      item.entry.state=state;item.entry.durationMs=Math.round(performance.now()-item.start);
      if(state==="failed"){
        const reason=request.failure()?.errorText??"";
        item.entry.failure=/^net::ERR_[A-Z0-9_]+$/.test(reason)?reason:"request failed";
      }
    };
    page.on("requestfinished",request=>finish(request,"finished"));
    page.on("requestfailed",request=>finish(request,"failed"));
  }
  async function capture(page,label,control,error){
    const id=String(++sequence).padStart(3,"0")+"-failure";
    const diagnostic={step:label,role:pages.get(page)??"unknown",error:safeErrorName(error),
      exception:safeException(error),callLog:safeCallLog(error),page:safeRequestPath(page.url()),at:new Date().toISOString(),
      control:control?{visible:null,enabled:null}:null,requests:history.map(x=>({...x,elapsedMs:x.durationMs??Math.max(0,Date.now()-Date.parse(x.startedAt))})),screenshot:null};
    if(control){
      diagnostic.control.visible=await control.isVisible().catch(()=>null);
      diagnostic.control.matches=await control.count().catch(()=>null);
      diagnostic.control.enabled=await control.isEnabled({timeout:1000}).catch(()=>null);
    }
    try{
      await page.screenshot({path:join(directory,id+".png"),timeout:3000,
        mask:[page.locator(screenshotMask)],maskColor:"#000000"});
      diagnostic.screenshot=id+".png";
    }catch{diagnostic.screenshotError="Screenshot unavailable";}
    await write(id,diagnostic);
    console.error("BROWSER_STEP_FAILURE",label,diagnostic.error,id+".json");
  }
  async function step(page,label,control,action){
    const entry={step:label,role:pages.get(page)??"unknown",status:"running",at:new Date().toISOString()};
    steps.push(entry);
    console.log("BROWSER_STEP",label);
    const started=performance.now();
    await writeSteps();
    try{
      const result=await action();entry.status="passed";return result;
    }catch(error){
      entry.status="failed";
      if(error&&typeof error==="object")seen.add(error);
      await capture(page,label,control,error).catch(()=>console.error("BROWSER_DIAGNOSTIC_CAPTURE_FAILED",label));
      throw error;
    }finally{
      entry.durationMs=Math.round(performance.now()-started);
      await writeSteps();
    }
  }
  // Keep the existing optional confirmation semantics, but name the interaction
  // separately from the role selector and observe any acceptance error.
  function acceptNextDialog(page,label){
    let confirmation;
    const accept=dialog=>{
      confirmation=step(page,label,null,()=>dialog.accept());
      void confirmation.catch(()=>{});
    };
    page.once("dialog",accept);
    return async()=>{page.off("dialog",accept);if(confirmation)await confirmation;};
  }
  async function failure(label,error){
    if(error&&typeof error==="object"&&seen.has(error))return;
    if(!pages.size){
      await write("startup-failure",{step:label,error:safeErrorName(error),exception:safeException(error),callLog:safeCallLog(error)});
      return;
    }
    for(const page of pages.keys())await capture(page,label,null,error).catch(()=>console.error("BROWSER_DIAGNOSTIC_CAPTURE_FAILED",label));
  }
  return {watch,step,failure,acceptNextDialog};
}
