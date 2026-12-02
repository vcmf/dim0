/** Persistent HTTPS Owner catalog rehearsal: normal private origin, non-temp store, no QA flags. */
import assert from "node:assert/strict";
import {randomUUID,randomBytes,createHash} from "node:crypto";
import {DatabaseSync} from "node:sqlite";
import {Client} from "@modelcontextprotocol/sdk/client/index.js";
import {StreamableHTTPClientTransport,StreamableHTTPError} from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import {readFile} from "node:fs/promises";
import {execFileSync} from "node:child_process";
import {createServer as createHttpsServer} from "node:https";
import {createServer as createHttpServer} from "node:http";
import {nativeTypedDataProof} from "./helpers/native-typed-data-proof.mjs";
import {request as httpRequest} from "node:http";
import {getCACertificates,setDefaultCACertificates} from "node:tls";
import {spawn} from "node:child_process";
import {createServer} from "node:net";
import {mkdtemp,mkdir,rm,writeFile,cp,access} from "node:fs/promises";
import {homedir,tmpdir} from "node:os";
import {join,resolve} from "node:path";
import {fileURLToPath} from "node:url";
import {createJazz,sqlite} from "jazz-tools/backend";
import {app} from "@patchboard/jazz-schema";
import permissions from "@patchboard/jazz-schema/private.permissions.json" with {type:"json"};
import {chromium,expect} from "@playwright/test";
import {uiRegressionProof} from "./helpers/ui-regression-proof.mjs";
import {navigateStyled} from "./helpers/styled-navigation.mjs";
import {canvasPaginationProof} from "./helpers/canvas-pagination-proof.mjs";
import {answerDiagramFollowupProof} from "./helpers/answer-diagram-followup-proof.mjs";
import {nativeAssistantProof} from "./helpers/native-assistant-proof.mjs";
import {runPassiveNoteProof} from "./helpers/passive-note-proof.mjs";
import {sprintWorkspaceProof} from "./helpers/sprint-workspace-proof.mjs";
import {runnableFormatProof} from "./helpers/runnable-format-proof.mjs";
import {runOfflineNoteProof} from "./helpers/offline-note-proof.mjs";
import {createBrowserDiagnostics,safeRequestPath,safeException} from "./helpers/browser-diagnostics.mjs";

const restoreRehearsal=process.argv.includes("--restore");
const presentation=process.argv.includes("--presentation");
const narrowChrome=process.argv.includes("--narrow-chrome");
const passiveNote=process.argv.includes("--passive-note");
const offlineNote=process.argv.includes("--offline-note");
const rowEditing=process.argv.includes("--row-editing");
const assistant=process.argv.includes("--assistant");
const uiRegressions=process.argv.includes("--ui-regressions");
const typedAssistant=process.argv.includes("--assistant-typed-qa");
const helium=(uiRegressions||assistant||typedAssistant||passiveNote||narrowChrome||rowEditing)&&process.argv.includes("--helium");
const persistentMcp=process.argv.includes("--persistent-mcp");
const filteredSharing=process.argv.includes("--filtered-sharing");
const patchboard=resolve(fileURLToPath(new URL("../../../",import.meta.url)));
const webui=resolve(patchboard,"../../webui");
const root=await mkdtemp(typedAssistant?join(tmpdir(),"patchboard-private-ci-"):join(homedir(),".dim0-persistent-catalog-rehearsal-"));
let storeRoot=root;
if(restoreRehearsal){storeRoot=join(root,"original");await mkdir(storeRoot,{mode:0o700});}
const evidence=process.env.DIM0_PERSISTENT_CATALOG_EVIDENCE ? resolve(process.env.DIM0_PERSISTENT_CATALOG_EVIDENCE) : await mkdtemp(join(tmpdir(),"dim0-persistent-catalog-evidence-"));
await mkdir(evidence,{recursive:true,mode:0o700});
const diagnostics=await createBrowserDiagnostics(join(evidence,"diagnostics"));
const freePort=()=>new Promise((yes,no)=>{
  const s=createServer().once("error",no);
  s.listen(0,"127.0.0.1",()=>{const port=s.address().port;s.close(()=>yes(port));});
});
const uiPort=await freePort();let backendPort=await freePort();while(uiPort===backendPort)backendPort=await freePort();
let tlsPort=await freePort();while([uiPort,backendPort].includes(tlsPort))tlsPort=await freePort();
const hostname=typedAssistant?"localhost":"dim0-persistent.localhost",origin=(typedAssistant?"http://":"https://")+hostname+":"+tlsPort;
const host=new URL(origin).host,cert=join(root,"fixture-cert.pem"),key=join(root,"fixture-key.pem");
execFileSync("openssl",["req","-x509","-newkey","rsa:2048","-nodes","-days","1","-subj","/CN="+hostname,
  "-addext","subjectAltName=DNS:"+hostname,"-keyout",key,"-out",cert],{stdio:"ignore"});
// Trust only this fixture certificate in this process and its children.
// Never disable TLS certificate verification for Node.
setDefaultCACertificates([...getCACertificates("default"),await readFile(cert,"utf8")]);
const proxy=(req,res)=>{
  if(req.headers.host!==host){res.writeHead(421);res.end();return;}
  // Never destroy a pooled upstream socket after a normally completed
  // response: it could already be serving another asset or API request.
  const headers={...req.headers,connection:"close","x-forwarded-proto":typedAssistant?"http":"https"};
  delete headers["proxy-connection"];
  const upstream=httpRequest({hostname:"127.0.0.1",port:uiPort,path:req.url,method:req.method,headers,agent:false},r=>{
    const reply={...r.headers};
    delete reply.connection;delete reply["keep-alive"];
    res.writeHead(r.statusCode,reply);r.pipe(res);
  });
  upstream.on("error",()=>{if(!res.headersSent)res.writeHead(502);res.end();});
  res.once("close",()=>{if(!res.writableFinished)upstream.destroy();});
  req.pipe(upstream);
};
const tls=typedAssistant?createHttpServer(proxy):createHttpsServer({key:await readFile(key),cert:await readFile(cert)},proxy);
await new Promise((yes,no)=>tls.once("error",no).listen(tlsPort,"127.0.0.1",yes));
const env=Object.fromEntries(Object.entries(process.env).filter(([k])=>!/^(PATCHBOARD_|DIM0_|BETTER_AUTH_|VITE_|JAZZ_|DATABASE_URL$|APP_PORT$|PORT$)/.test(k)));
Object.assign(env,{CI:"1",PATCHBOARD_PRIVATE_ROOT:storeRoot,PATCHBOARD_PRIVATE_DEV:typedAssistant?"1":"0",PATCHBOARD_PRIVATE_ORIGIN:origin,
  PATCHBOARD_PRIVATE_PORT:String(backendPort),PATCHBOARD_OAUTH_CI_RESTART:typedAssistant?"1":"0",PATCHBOARD_QA_TYPED_RECORD:typedAssistant?"1":"0",PATCHBOARD_QA_HTTPS_TEXT_TABLE:"0",PATCHBOARD_PERSISTENT_TEXT_CATALOG:"0",PATCHBOARD_PERSISTENT_FILTERED_SHARING:"0",PATCHBOARD_PERSISTENT_MCP_TABLE_CREATE:"0",PATCHBOARD_PERSISTENT_NATIVE_ROW_EDITING:"0",PATCHBOARD_ACC051_INFLIGHT_QA:"0",
  PATCHBOARD_PRIVATE_DIM0_ONLY:"1",VITE_DIM0_JAZZ_CANVAS:"1",VITE_DIM0_QA_NATIVE_SAVED_VIEW:"0",VITE_DIM0_QA_NATIVE_CATALOG_READONLY:"0",VITE_DIM0_PERSISTENT_TEXT_CATALOG:"1",VITE_DIM0_PERSISTENT_FILTERED_SHARING:"0",VITE_DIM0_PERSISTENT_NATIVE_ROW_EDITING:rowEditing?"1":"0",DIM0_JAZZ_PUBLIC_HOST:hostname,APP_PORT:String(uiPort),NODE_EXTRA_CA_CERTS:cert});
const jobs=[];
const persistentContexts=new Set();
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
function launch(command,args,cwd,extra={}){
  const child=spawn(command,args,{cwd,env:{...env,...extra},detached:true,stdio:["ignore","pipe","pipe"]});
  child.stdout.resume();child.stderr.resume();
  const done=new Promise((yes,no)=>{child.once("error",no);child.once("exit",yes);});
  const job={child,done};jobs.push(job);return job;
}
async function execute(command,args,cwd,extra={}){assert.equal(await launch(command,args,cwd,extra).done,0,"QA build/migration failed");}
async function stop(job){
  if(!job||job.child.exitCode!==null||job.child.signalCode!==null)return;
  try{process.kill(-job.child.pid,"SIGTERM");}catch{}
  await Promise.race([job.done,sleep(3000)]);
  if(job.child.exitCode===null&&job.child.signalCode===null){try{process.kill(-job.child.pid,"SIGKILL");}catch{}await job.done;}
}
async function ready(job,url){
  for(let i=0;i<160;i++){
    assert.equal(job.child.exitCode,null,"QA service exited");
    try{if((await fetch(url,{signal:AbortSignal.timeout(1000)})).ok)return;}catch{}
    await sleep(250);
  }throw Error("QA service not ready");
}
let backend,frontend,browser,backendMode="0",sharingMode="0",mcpMode="0";
const vite=join(webui,"node_modules/.bin/vite");
const options={timeout:30000};
function rawBackend(path,requestHost){
  return new Promise((yes,no)=>{
    const req=httpRequest({hostname:"127.0.0.1",port:backendPort,path,headers:{Host:requestHost}},res=>{
      res.resume();res.on("end",()=>yes({status:res.statusCode,headers:res.headers}));
    });req.on("error",no);req.setTimeout(2000,()=>req.destroy(Error("Timeout")));req.end();
  });
}
async function startBackend(enabled=backendMode,sharing=sharingMode,mcp=mcpMode){
  backendMode=enabled;sharingMode=sharing;mcpMode=mcp;
  const profile={PATCHBOARD_PRIVATE_ROOT:storeRoot,PATCHBOARD_PERSISTENT_TEXT_CATALOG:enabled,PATCHBOARD_PERSISTENT_FILTERED_SHARING:sharing,PATCHBOARD_PERSISTENT_MCP_TABLE_CREATE:mcp,PATCHBOARD_PERSISTENT_NATIVE_ROW_EDITING:rowEditing&&enabled==="1"?"1":"0"};
  backend=restoreRehearsal||rowEditing||assistant||uiRegressions
    ?launch(process.execPath,["--import","tsx","src/private-demo.ts"],join(patchboard,"apps/server"),profile)
    :launch("pnpm",["--filter","@patchboard/server","exec","tsx","src/private-demo.ts"],patchboard,profile);
  for(let i=0;i<160;i++){
    assert.equal(backend.child.exitCode,null,"QA backend exited");
    try{if((await rawBackend("/health",host)).status===200)return;}catch{}
    await sleep(250);
  }throw Error("Backend readiness failed");
}
async function startFrontend(sharing=filteredSharing||presentation||restoreRehearsal||narrowChrome||passiveNote?"1":"0"){
  const buildDir=join(root,"native-persistent-"+sharing);
  await execute(vite,["build","--outDir",buildDir],webui,{VITE_DIM0_PERSISTENT_FILTERED_SHARING:sharing});
  frontend=launch(vite,["preview","--outDir",buildDir,"--host","127.0.0.1","--port",String(uiPort),"--strictPort"],webui,{PATCHBOARD_PERSISTENT_TEXT_CATALOG:"1"});
  await ready(frontend,origin+"/signup");
  await ready(frontend,origin+"/patchboard-private/api/me");
  assert.deepEqual(await (await fetch(origin+"/patchboard-private/api/me")).json(),{signedIn:false});
  return buildDir;
}
const api=(page,path,data)=>page.evaluate(async({path,data})=>{
  const r=await fetch("/patchboard-private/api/"+path,{credentials:"same-origin",cache:"no-store",
    ...(data===undefined?{}:{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(data)})});
  return {status:r.status,body:await r.json()};
},{path,data});
async function account(role,persistent=false){
  const userDataDir=persistent?join(root,"offline-note-browser-profile"):undefined;
  const context=userDataDir
    ? await chromium.launchPersistentContext(userDataDir,{headless:true,viewport:{width:1440,height:900},ignoreHTTPSErrors:true,serviceWorkers:"block",permissions:["clipboard-read","clipboard-write"]})
    : await browser.newContext({viewport:{width:1440,height:900},ignoreHTTPSErrors:true,serviceWorkers:"block",permissions:["clipboard-read","clipboard-write"]});
  if(userDataDir)persistentContexts.add(context);
  await context.route("**/*",route=>{
    const u=new URL(route.request().url());
    return u.origin===origin||["data:","blob:"].includes(u.protocol)?route.continue():route.abort();
  });
  const page=await context.newPage();page.setDefaultTimeout(30000);
  diagnostics.watch(page,role,origin);
  page.on("pageerror",error=>console.error("LOCAL_BROWSER_ERROR",role,process.argv.includes("--runnable-format")?safeException(error):""));
  page.on("response",r=>{const u=new URL(r.url());if(u.origin===origin && r.status()>=400)console.log("LOCAL_BROWSER_HTTP",r.status(),safeRequestPath(r.url()));});
  const cdp=await context.newCDPSession(page);await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator",{options:{protocol:"ctap2",transport:"internal",hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  const signup=page.getByRole("button",{name:"Create account with passkey",exact:true});
  await diagnostics.step(page,role+" signup: navigate to signup",null,()=>page.goto(origin+"/signup",{waitUntil:"load"}));
  // An unstyled page is not valid native UI evidence.
  await diagnostics.step(page,role+" signup: stylesheets ready",signup,async()=>{
    // A failed stylesheet can still have an empty CSSStyleSheet object.
    // Retry only pre-signup navigation, never an account creation or board write.
    const styled=()=>page.evaluate(()=>{
      const links=Array.from(document.querySelectorAll('link[rel="stylesheet"]'));
      return links.some(link=>new URL(link.href).pathname.includes("/assets/index-")) &&
        links.every(link=>{try{return !!link.sheet && link.sheet.cssRules.length>0;}catch{return false;}});
    });
    for(let attempt=0;attempt<2;attempt++){
      try{await expect.poll(styled,{timeout:5000}).toBe(true);return;}
      catch(error){
        if(attempt===1)throw error;
        console.log("BROWSER_SIGNUP_STYLESHEET_RETRY",role);
        await page.reload({waitUntil:"load"});
      }
    }
  });
  await diagnostics.step(page,role+" signup: click Create account with passkey",signup,()=>signup.click({timeout:30000}));
  await diagnostics.step(page,role+" signup: wait for boards",signup,()=>expect(page).toHaveURL(origin+"/boards",options));
  const identity=await diagnostics.step(page,role+" signup: verify signed-in identity",null,async()=>{
    const result=(await api(page,"me")).body;assert.ok(result.signedIn);return result;
  });
  return {context,page,identity,userDataDir};
}
async function restartOwnerProfile(owner){
  await owner.context.close();persistentContexts.delete(owner.context);
  const context=await chromium.launchPersistentContext(owner.userDataDir,{headless:true,viewport:{width:1440,height:900},ignoreHTTPSErrors:true,serviceWorkers:"block",permissions:["clipboard-read","clipboard-write"]});
  persistentContexts.add(context);
  await context.route("**/*",route=>{
    const u=new URL(route.request().url());
    return u.origin===origin||["data:","blob:"].includes(u.protocol)?route.continue():route.abort();
  });
  const page=await context.newPage();page.setDefaultTimeout(30000);
  diagnostics.watch(page,"Owner restarted",origin);
  page.on("pageerror",()=>console.error("LOCAL_BROWSER_ERROR","Owner restarted"));
  page.on("response",response=>{const u=new URL(response.url());if(u.origin===origin&&response.status()>=400)console.log("LOCAL_BROWSER_HTTP",response.status(),safeRequestPath(response.url()));});
  const cdp=await context.newCDPSession(page);await cdp.send("WebAuthn.enable");
  await cdp.send("WebAuthn.addVirtualAuthenticator",{options:{protocol:"ctap2",transport:"internal",hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
  owner.context=context;owner.page=page;
  return page;
}
async function stopClosedStore(){
  assert.equal(backend.child.exitCode,null);
  assert.equal(backend.child.kill("SIGTERM"),true);
  const result=await Promise.race([backend.done,new Promise((_,reject)=>{const timer=setTimeout(()=>reject(Error("Graceful stop timed out; do not copy")),20000);timer.unref();backend.done.finally(()=>clearTimeout(timer));})]);
  assert.equal(result,0,"Backend did not close cleanly; do not copy");
}
async function offline(action){
  const phase=stage;
  const mark=substep=>{if(uiRegressions){stage=phase+": "+substep;console.log("OFFLINE_STEP",stage);}};
  mark("stop backend and wait for Jazz close");
  if(restoreRehearsal||rowEditing||uiRegressions)await stopClosedStore();else await stop(backend);
  process.env.JAZZ_APP_DIR=join(patchboard,"packages/jazz-schema");
  mark("open offline Jazz store");
  const jazz=await createJazz({app,permissions,store:sqlite({path:join(storeRoot,"jazz")}),authenticate:()=>null}).ready();
  try{mark("read or seed fixture");await action(jazz.db);}
  finally{await jazz.close();}
  mark("restart backend");
  await startBackend();
  stage=phase;
}
const save=(name,data)=>writeFile(join(evidence,name+".json"),JSON.stringify(data,null,2),{mode:0o600});
const grid=page=>page.getByRole("table",{name:"Saved view records"});
const names=["typedDatasets","typedFields","typedViews","typedRecords","typedCatalogReceipts","typedCatalogEvents","typedPatchReceipts","typedPatchEvents"];
const zero=Object.fromEntries(names.map(n=>[n,0]));
const one={...zero,typedDatasets:1,typedFields:1,typedViews:1,typedRecords:1,typedCatalogReceipts:1,typedCatalogEvents:1,typedPatchReceipts:1,typedPatchEvents:1};
const counts=s=>Object.fromEntries(names.map(n=>[n,s[n].length]));
async function snapshot(board,page){
  if(page)await page.goto("about:blank");
  let rows;
  await offline(async db=>{rows=Object.fromEntries(await Promise.all(names.map(async n=>[n,(await db.all(app[n].where({boardId:board}))).sort((a,b)=>a.id.localeCompare(b.id))])));});
  return rows;
}


async function runFilteredSharing(board,owner,recipient){
  const op=owner.page,rp=recipient.page,boardUrl=origin+"/boards/"+board;
  const openData=async()=>{
    await op.getByRole("button",{name:"Open board Data"}).click();
    const data=op.getByRole("region",{name:"Board Data"});
    await expect(data).toBeVisible(options);
    return data;
  };
  const see=async(page,text,total)=>{
    await expect(grid(page).getByRole("cell",{name:text,exact:true})).toBeVisible(options);
    await expect(page.getByText(total+" matching records",{exact:true})).toBeVisible(options);
    await expect(grid(page).getByRole("columnheader")).toHaveCount(1);
    await expect(grid(page).getByRole("columnheader",{name:"Title",exact:true})).toBeVisible();
  };
  const cleared=async()=>{
    await expect(rp.getByRole("alert")).toContainText("revoked or is unavailable",options);
    await expect(grid(rp)).toHaveCount(0);
    await expect(rp.getByText(/matching records/)).toHaveCount(0);
    await expect(rp.getByRole("button",{name:"First page"})).toBeDisabled();
    await expect(rp.getByRole("button",{name:"Next page"})).toBeDisabled();
  };
  stage="catalog-only profile does not expose sharing routes";
  await stop(backend);await startBackend("1","0");
  await op.goto(boardUrl);
  assert.equal((await api(op,"records/views?board_id="+board)).status,200);
  for(const action of ["create","share","revoke","query","revise"])
    assert.equal((await api(op,"records/views/"+action,{})).status,404);
  assert.equal((await api(op,"records/views/shares?board_id="+board)).status,404);
  stage="native table, rows and filtered view";
  await stop(backend);await startBackend("1","1");
  await op.goto(boardUrl);
  let data=await openData();
  await expect(data.getByText("No saved views on this board.",{exact:true})).toBeVisible(options);
  const tableResponse=op.waitForResponse(r=>r.url().endsWith("/records/tables/create")&&r.request().method()==="POST");
  await data.getByLabel("Table name",{exact:true}).fill("Persistent sharing");
  await data.getByRole("button",{name:"Create table",exact:true}).click();
  const table=await tableResponse;assert.equal(table.status(),201);
  const created=await table.json(),tableInput=table.request().postDataJSON();
  const {datasetId:dataset,fieldId:title,defaultViewId:allRows}=created;
  await expect(grid(op)).toHaveAttribute("data-view-id",allRows,options);
  const added=[],inputs=[];
  for(const value of ["Demo alpha","Internal planning","Demo beta"]){
    const response=op.waitForResponse(r=>r.url().endsWith("/records/rows/create")&&r.request().method()==="POST");
    await data.getByLabel("New row Title",{exact:true}).fill(value);
    await data.getByRole("button",{name:"Add row",exact:true}).click();
    const reply=await response;assert.equal(reply.status(),201);
    const row=await reply.json();
    assert.equal(row.updatedBy,owner.identity.accountId);
    added.push(row);inputs.push(reply.request().postDataJSON());
    await expect(op.getByText(added.length+" matching records",{exact:true})).toBeVisible(options);
    await expect(data.getByLabel("New row Title",{exact:true})).toHaveValue("");
  }
  await see(op,"Demo alpha",3);
  await data.getByRole("button",{name:"Next page"}).click();await see(op,"Demo beta",3);
  await data.getByRole("button",{name:"Next page"}).click();await see(op,"Internal planning",3);
  await data.getByLabel("Saved view name",{exact:true}).fill("Demo items");
  await data.getByLabel("Title starts with",{exact:true}).fill("Demo");
  const saveResponse=op.waitForResponse(r=>r.url().endsWith("/records/views/create")&&r.request().method()==="POST");
  await data.getByRole("button",{name:"Save view",exact:true}).click();
  const saved=await saveResponse;assert.equal(saved.status(),201);
  const view=(await saved.json()).viewId,definition=saved.request().postDataJSON();
  const ref={board_id:board,dataset_id:dataset,view_id:view};
  await see(op,"Demo alpha",2);
  await expect(grid(op)).toHaveAttribute("data-view-id",view);
  await op.screenshot({animations:"disabled",path:join(evidence,"owner-filtered.png")});
  await op.keyboard.press("Escape");
  stage="native copied link and independent recipient";
  await rp.getByRole("button",{name:"Sign out",exact:true}).click();
  await expect(rp).toHaveURL(origin+"/signin",options);
  await op.getByRole("button",{name:"Share this board"}).click();
  const group=op.getByRole("group",{name:"Share saved view Demo items",exact:true});
  const issueResponse=op.waitForResponse(r=>r.url().endsWith("/records/views/share")&&r.request().method()==="POST");
  await group.getByRole("button",{name:"Create view link",exact:true}).click();
  const issue=await issueResponse;assert.equal(issue.status(),201);
  const issued=await issue.json();
  await group.getByRole("button",{name:"Copy view link",exact:true}).click();
  await expect(group.getByText("View link copied.",{exact:true})).toBeVisible(options);
  const copied=await op.evaluate(()=>navigator.clipboard.readText());
  const u=new URL(copied);
  assert.equal(u.origin,origin);assert.equal(u.pathname,"/shared-view/"+board+"/"+dataset+"/"+view);
  assert.equal(u.search,"");assert.match(u.hash,/^#share=[A-Za-z0-9_-]{43}$/);
  assert.equal(new URLSearchParams(u.hash.slice(1)).get("share"),issued.shareToken);
  const query={...ref,share_token:issued.shareToken,page_size:1};
  const metadataPath="records/views/shares?"+new URLSearchParams(ref);
  const active={shareId:issued.shareId,shareVersion:1,revoked:false};
  assert.deepEqual((await api(op,metadataPath)).body.shares,[active]);
  await op.keyboard.press("Escape");
  const boardFetches=[];
  const observeLanding=r=>{
    if(["/patchboard-private/api/board","/patchboard-private/api/canvas","/patchboard-private/api/join"].includes(new URL(r.url()).pathname))boardFetches.push(true);
  };
  rp.on("request",observeLanding);
  await rp.goto(copied,{waitUntil:"domcontentloaded"});
  await rp.getByRole("button",{name:"Sign in with passkey",exact:true}).click();
  await see(rp,"Demo alpha",2);
  assert.equal((await api(rp,"me")).body.id,recipient.identity.id);
  assert.deepEqual(boardFetches,[]);rp.off("request",observeLanding);
  assert.equal((await api(rp,"records/views/query",{...query,record_id:added[1].recordId})).status,404);
  assert.equal((await api(rp,"records/views/query",{...query,requested_field_ids:[randomUUID()]})).status,400);
  const first=await api(rp,"records/views/query",query);
  assert.equal(first.status,200);assert.deepEqual(first.body.fields,[title]);
  assert.deepEqual(first.body.columns,[{id:title,name:"Title"}]);
  assert.deepEqual(first.body.rows.map(r=>r.cells),[{[title]:"Demo alpha"}]);
  await rp.getByRole("button",{name:"Next page"}).click();await see(rp,"Demo beta",2);
  await expect(rp.getByText("Internal planning",{exact:true})).toHaveCount(0);
  await rp.screenshot({animations:"disabled",path:join(evidence,"recipient-page-two.png")});
  const denied={
    canvas:(await api(rp,"canvas?board_id="+board)).status,
    table:(await api(rp,"records/tables/create",{...tableInput,request_id:randomUUID()})).status,
    row:(await api(rp,"records/rows/create",{...inputs[0],request_id:randomUUID()})).status,
    view:(await api(rp,"records/views/create",definition)).status,
    list:(await api(rp,"records/views?board_id="+board)).status,
    ownerQuery:(await api(rp,"records/views/owner-query",{...ref,page_size:1})).status,
    shares:(await api(rp,metadataPath)).status,
    issue:(await api(rp,"records/views/share",ref)).status,
    revoke:(await api(rp,"records/views/revoke",{...ref,share_id:issued.shareId,expected_version:1})).status,
    otherView:(await api(rp,"records/views/query",{...query,view_id:allRows})).status,
  };
  assert.ok(Object.values(denied).every(status=>status===403),JSON.stringify(denied));
  assert.deepEqual((await api(rp,"boards")).body.boards,[]);
  assert.deepEqual((await api(rp,"account/connected-apps")).body.grants,[]);
  const unsupported={
    dataset:(await api(rp,"records/dataset?"+new URLSearchParams({board_id:board,dataset_id:dataset}))).status,
    patch:(await api(op,"records/patch",{})).status,
    revise:(await api(op,"records/views/revise",{})).status,
  };
  assert.deepEqual(unsupported,{dataset:404,patch:404,revise:404});
  const meta=await (await fetch(origin+"/.well-known/oauth-authorization-server/patchboard-auth")).json();
  assert.ok(Array.isArray(meta.scopes_supported)&&!meta.scopes_supported.includes("table:create"));

  stage="active share survives restart of both durable stores";
  const before=await snapshot(board,op);
  const expected={...one,typedViews:2,typedRecords:3,typedPatchReceipts:3,typedPatchEvents:3};
  assert.deepEqual(counts(before),expected);
  assert.deepEqual(before.typedRecords.map(r=>r.cells[title]).sort(),["Demo alpha","Demo beta","Internal planning"]);
  assert.deepEqual(before.typedRecords.map(r=>r.updatedBy),Array(3).fill(owner.identity.accountId));
  assert.deepEqual(before.typedViews.find(v=>v.id===view).allowedFieldIds,[title]);
  await op.goto(boardUrl);
  assert.deepEqual((await api(op,metadataPath)).body.shares,[active]);
  const next=await api(rp,"records/views/query",{...query,cursor:first.body.nextCursor});
  assert.equal(next.status,200);assert.deepEqual(next.body.rows.map(r=>r.cells),[{[title]:"Demo beta"}]);
  await rp.reload();await see(rp,"Demo alpha",2);
  await rp.getByRole("button",{name:"Next page"}).click();await see(rp,"Demo beta",2);
  await rp.screenshot({animations:"disabled",path:join(evidence,"recipient-after-restart.png")});

  stage="native revoke and next fetch clears recipient";
  await op.getByRole("button",{name:"Share this board"}).click();
  const revokeResponse=op.waitForResponse(r=>r.url().endsWith("/records/views/revoke")&&r.request().method()==="POST");
  await group.getByRole("button",{name:"Revoke view link",exact:true}).click();
  const revoked=await revokeResponse;assert.equal(revoked.status(),200);
  const revokedMetadata={shareId:issued.shareId,shareVersion:2,revoked:true};
  assert.deepEqual(await revoked.json(),revokedMetadata);
  await expect(group.getByText("View link revoked.",{exact:true})).toBeVisible(options);
  const denial=rp.waitForResponse(r=>r.url().endsWith("/records/views/query")&&r.status()===403);
  await rp.getByRole("button",{name:"Refresh view"}).click();await denial;await cleared();
  await rp.screenshot({animations:"disabled",path:join(evidence,"recipient-revoked.png")});
  await rp.reload();await cleared();
  const after=await snapshot(board,op);assert.deepEqual(after,before);
  await rp.reload();await cleared();
  await op.goto(boardUrl);assert.deepEqual((await api(op,metadataPath)).body.shares,[revokedMetadata]);
  data=await openData();
  await data.getByRole("button",{name:"Open saved view All rows",exact:true}).click();
  await see(op,"Demo alpha",3);
  await data.getByRole("button",{name:"Next page"}).click();await see(op,"Demo beta",3);
  await data.getByRole("button",{name:"Next page"}).click();await see(op,"Internal planning",3);
  await op.keyboard.press("Escape");

  console.log("PERSISTENT_FILTERED_SHARING_RESTART_REVOKE_PASS",JSON.stringify({viewId:view,shareId:issued.shareId,activeAfterRestart:true,revokedNextFetch:403,ownerRetained:3,counts:counts(after)}));
  stage="quiesce browser pages before switching sharing off";
  // Stop periodic canvas traffic before intentionally taking its services down.
  // This is a profile/build switch, not the live revocation/restart test above.
  await op.goto("about:blank");await rp.goto("about:blank");
  await stop(frontend);await stop(backend);
  stage="start catalog-only backend and build";
  await startBackend("1","0");await startFrontend("0");
  stage="catalog-only Owner readback";
  await op.goto(boardUrl);
  await rp.goto(origin+"/boards");
  assert.equal((await api(op,"me")).body.id,owner.identity.id);
  assert.equal((await api(rp,"me")).body.id,recipient.identity.id);
  data=await openData();await data.getByRole("button",{name:"Open saved view All rows",exact:true}).click();
  await see(op,"Demo alpha",3);
  await expect(data.getByRole("button",{name:"Save view",exact:true})).toHaveCount(0);
  await expect(data.getByRole("button",{name:"Add row",exact:true})).toBeVisible();
  await op.keyboard.press("Escape");
  await op.getByRole("button",{name:"Share this board"}).click();
  await expect(op.getByRole("region",{name:"Saved view links"})).toHaveCount(0);
  stage="catalog-only ordinary invitation";
  const ordinary=op.waitForResponse(r=>r.url().endsWith("/api/invite")&&r.request().method()==="POST");
  await op.getByRole("dialog").getByRole("button",{name:"Create link",exact:true}).click();
  assert.equal((await ordinary).status(),201);
  stage="catalog-only direct route denials";
  const off={
    create:(await api(op,"records/views/create",definition)).status,
    share:(await api(op,"records/views/share",ref)).status,
    revoke:(await api(op,"records/views/revoke",{...ref,share_id:issued.shareId,expected_version:2})).status,
    shares:(await api(op,metadataPath)).status,
    query:(await api(rp,"records/views/query",query)).status
  };
  assert.ok(Object.values(off).every(status=>status===404),JSON.stringify(off));
  stage="catalog-only landing and durable audit";
  const offPage=await recipient.context.newPage();await offPage.goto(copied,{waitUntil:"domcontentloaded"});
  await expect(offPage.getByRole("heading",{name:"Saved view unavailable",exact:true})).toBeVisible(options);
  assert.deepEqual(await snapshot(board,op),before);
  assert.deepEqual(boardFetches,[]);
  await save("persistent-filtered-sharing-trace",{
    profile:"persistent HTTPS local fixture",qaFlags:false,created,viewId:view,shareId:issued.shareId,
    rows:added.map(r=>r.recordId),allowedField:title,canonicalTitles:["Demo alpha","Demo beta","Internal planning"],
    filteredTitles:["Demo alpha","Demo beta"],actualClipboard:true,recipientMemberships:0,oauthGrants:0,
    activeMetadata:active,activeAfterRestart:true,oldCursorAfterRestart:true,revokedMetadata,
    revokedNextFetch:403,clearedGridAndCount:true,disabledPagination:true,reloadAndRestartDenied:true,
    denied,unsupported,off,ordinaryInviteStatus:201,counts:counts(before),ownerRetained:3,unchanged:true
  });
  console.log("PERSISTENT_FILTERED_SHARING_PASS",JSON.stringify({datasetId:dataset,fieldId:title,viewId:view,shareId:issued.shareId,counts:counts(before),activeAfterRestart:true,revokedNextFetch:403,ownerRetained:3,off}));
}

const mcpURL=origin+"/patchboard-private-mcp",callback="http://127.0.0.1:7432/callback";
const args=(board,requestId=randomUUID(),name="Persistent MCP rehearsal")=>({operation:"dataset.create.v1",input:{
  board_id:board,request_id:requestId,name,primary_field_name:"Title",default_view_name:"All rows"}});
const clientList=[];
async function authorize(account,board,scope,label,language="en"){
  const meta=await fetch(origin+"/.well-known/oauth-authorization-server/patchboard-auth");
  assert.equal(meta.status,200);const metadata=await meta.json();
  for(const key of ["registration_endpoint","authorization_endpoint","token_endpoint"])assert.equal(new URL(metadata[key]).origin,origin);
  const reg=await fetch(metadata.registration_endpoint,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
    client_name:label,application_type:"native",redirect_uris:[callback],token_endpoint_auth_method:"none",
    grant_types:["authorization_code"],response_types:["code"],scope
  })});
  assert.equal(reg.status,201);const {client_id}=await reg.json();
  const verifier=randomBytes(32).toString("base64url"),state=randomUUID();
  const auth=new URL(metadata.authorization_endpoint);
  for(const [k,v] of Object.entries({client_id,response_type:"code",redirect_uri:callback,code_challenge:createHash("sha256").update(verifier).digest("base64url"),code_challenge_method:"S256",state,scope,resource:mcpURL}))auth.searchParams.set(k,v);
  const page=account.page;
  await page.route(callback+"**",route=>route.fulfill({status:200,body:"Local callback"}));
  await page.goto(auth.href,{waitUntil:"domcontentloaded"});
  await expect(page).toHaveURL(url=>url.origin===origin&&url.searchParams.get("client_id")===client_id&&["/signin","/patchboard-private/oauth-consent"].includes(url.pathname));
  if(new URL(page.url()).pathname==="/signin")await page.getByRole("button",{name:"Sign in with passkey",exact:true}).click();
  const russian=language==="ru";
  await expect(page.getByRole("heading",{name:russian?"Разрешить подключение к SashAI":"Authorize a SashAI connection",exact:true})).toBeVisible(options);
  await expect(page.locator("html")).toHaveAttribute("lang",language);
  if(presentation){
    assert.ok((await page.title()).startsWith("SashAI"));
    assert.equal(await page.locator("#board option").count(),2);
    assert.equal(await page.locator("#board option").nth(1).getAttribute("value"),board);
    await expect(page.locator("#board option").nth(1)).toHaveText("Persistent catalog rehearsal ("+(russian?"Владелец":"owner")+")");
    for(const permission of scope.split(" "))await expect(page.getByText(permission,{exact:true})).toBeVisible();
  }
  if(scope.includes("table:create"))await expect(page.getByText("table:create",{exact:true})).toBeVisible(options);
  await page.getByLabel(russian?"Доска для подключения":"Approved board").selectOption(board);
  if(presentation)await page.screenshot({path:join(evidence,"consent-"+language+".png")});
  if(label==="Persistent scoped MCP")await page.screenshot({path:join(evidence,"sdk-consent.png")});
  await page.getByRole("button",{name:russian?"Разрешить доступ":"Authorize selected board"}).click();
  await page.waitForURL(url=>url.origin==="http://127.0.0.1:7432"&&url.searchParams.get("state")===state,{timeout:15000});
  const code=new URL(page.url()).searchParams.get("code");assert.ok(code);
  const token=await fetch(metadata.token_endpoint,{method:"POST",headers:{"content-type":"application/x-www-form-urlencoded"},body:new URLSearchParams({grant_type:"authorization_code",code,client_id,redirect_uri:callback,code_verifier:verifier,resource:mcpURL})});
  assert.equal(token.status,200);const {access_token}=await token.json();assert.ok(access_token);
  await page.goto(origin+"/settings");
  const grant=(await api(page,"account/connected-apps")).body.grants.find(g=>g.clientId===client_id&&g.boardId===board);
  assert.ok(grant);assert.equal(grant.grantVersion,1);
  const sql=new DatabaseSync(join(root,"auth","better-auth.sqlite"),{readOnly:true});
  try{
    const rows=sql.prepare("SELECT scopes FROM oauthConsent WHERE userId=? AND clientId=? AND referenceId=?").all(account.identity.id,client_id,grant.id);
    assert.equal(rows.length,1);
    assert.deepEqual(JSON.parse(rows[0].scopes).sort(),scope.split(" ").sort());
  }finally{sql.close();}
  return {token:access_token,board,clientId:client_id,grant};
}
async function connect(g){
  const c=new Client({name:"native-mcp-catalog-proof",version:"1"});
  clientList.push(c);
  await c.connect(new StreamableHTTPClientTransport(new URL(mcpURL),{requestInit:{headers:{Authorization:"Bearer "+g.token}}}));
  return c;
}
const listed=async c=>(await c.listTools()).tools.some(t=>t.name==="call-api-write");
const invoke=(c,input)=>c.callTool({name:"call-api-write",arguments:input});
function success(reply){assert.equal(reply.rejected,undefined);assert.equal(reply.isError,undefined);return JSON.parse(reply.content[0].text);}
function denied(reply,code){assert.equal(reply.isError,true);if(code)assert.equal(reply.content[0].text,code);}
const views=async(page,board)=>(await api(page,"records/views?board_id="+board));
async function nativeRead(page,board,created){
  await page.goto(origin+"/boards/"+board);
  await page.getByRole("button",{name:"Open board Data"}).click();
  const data=page.getByRole("region",{name:"Board Data"});
  await expect(data.getByRole("heading",{name:"Persistent MCP rehearsal",exact:true})).toBeVisible(options);
  await data.getByRole("button",{name:"Open saved view All rows",exact:true}).click();
  const t=grid(page);await expect(t).toBeVisible(options);
  await expect(t).toHaveAttribute("data-dataset-id",created.datasetId);
  await expect(t).toHaveAttribute("data-view-id",created.defaultViewId);
  await expect(t.getByRole("columnheader",{name:"Title",exact:true})).toHaveAttribute("data-field-id",created.fieldId);
  await expect(data.getByText("0 matching records",{exact:true})).toBeVisible(options);
  const v=await views(page,board);assert.equal(v.status,200);assert.equal(v.body.views.length,1);
  assert.deepEqual({datasetId:v.body.views[0].datasetId,fieldId:v.body.views[0].fields[0].id,defaultViewId:v.body.views[0].viewId},
    {datasetId:created.datasetId,fieldId:created.fieldId,defaultViewId:created.defaultViewId});
  return {datasetId:await t.getAttribute("data-dataset-id"),defaultViewId:await t.getAttribute("data-view-id"),fieldId:await t.getByRole("columnheader").getAttribute("data-field-id")};
}


async function runPersistentMcp(board,owner,other){
  const op=owner.page,np=other.page;
  const metadata=async()=>(await (await fetch(origin+"/.well-known/oauth-authorization-server/patchboard-auth")).json());
  const checkScopes=async enabled=>assert.equal((await metadata()).scopes_supported.includes("table:create"),enabled);
  const expected={...zero,typedDatasets:1,typedFields:1,typedViews:1,typedCatalogReceipts:1,typedCatalogEvents:1};
  const switchProfile=async mcp=>{
    await op.goto("about:blank");await np.goto("about:blank");
    await stop(backend);await startBackend("1","0",mcp);
    await op.goto(origin+"/boards");await np.goto(origin+"/boards");
  };
  const grantState=id=>{
    const sql=new DatabaseSync(join(root,"auth","better-auth.sqlite"),{readOnly:true});
    try{
      const g=sql.prepare("SELECT grant_version,revoked_at_ms FROM patchboard_oauth_grant WHERE id=?").get(id);
      return {version:g.grant_version,revoked:g.revoked_at_ms!==null,
        leases:sql.prepare("SELECT count(*) n FROM patchboard_mcp_write_lease WHERE grant_id=?").get(id).n,
        pending:!!sql.prepare("SELECT 1 FROM patchboard_grant_disconnect_pending WHERE grant_id=?").get(id)};
    }finally{sql.close();}
  };
  stage="catalog-only profile and old grant";
  await switchProfile("0");await checkScopes(false);
  const old=await authorize(owner,board,"board:read board:write","Persistent old scope");
  const oldClient=await connect(old);assert.equal(await listed(oldClient),false);
  denied(await invoke(oldClient,args(board)));
  assert.deepEqual(counts(await snapshot(board,op)),zero);
  stage="persistent MCP opt-in; old grant still lacks scope";
  await switchProfile("1");await checkScopes(true);
  const unauth=await fetch(mcpURL,{method:"POST",headers:{"content-type":"application/json",Accept:"application/json, text/event-stream"},body:JSON.stringify({jsonrpc:"2.0",id:1,method:"tools/list"})});
  assert.equal(unauth.status,401);
  assert.match(unauth.headers.get("www-authenticate")??"",/table:create/);
  await unauth.body?.cancel();
  assert.equal(await listed(oldClient),false);
  denied(await invoke(oldClient,args(board)));
  const missing=await authorize(owner,board,"board:read table:create","Persistent missing write");
  const missingClient=await connect(missing);assert.equal(await listed(missingClient),false);
  denied(await invoke(missingClient,args(board)));
  assert.deepEqual(counts(await snapshot(board,op)),zero);
  stage="current Viewer denied on same board";
  const scope="board:read board:write table:create";
  await op.goto(origin+"/boards");await np.goto(origin+"/boards");
  const invite=await api(op,"invite",{board_id:board,role:"viewer"});assert.equal(invite.status,201);
  const joined=await api(np,"join",{board_id:board,token:new URL(invite.body.invite_url).searchParams.get("invite")});assert.equal(joined.status,200);
  const viewer=await authorize(other,board,scope,"Persistent Viewer");
  const viewerClient=await connect(viewer);assert.equal(await listed(viewerClient),false);
  denied(await invoke(viewerClient,args(board)));
  assert.deepEqual(counts(await snapshot(board,op)),zero);
  stage="native Owner explicit consent and scoped SDK create";
  const consent=await authorize(owner,board,scope,"Persistent scoped MCP");
  const client=await connect(consent);
  const tools=(await client.listTools()).tools.map(t=>t.name);
  assert.ok(tools.includes("call-api-write"));
  assert.ok(!tools.includes("patch_typed_record")&&!tools.includes("read_typed_view"));
  denied(await invoke(client,args(randomUUID())),"BOARD_ACCESS_DENIED");
  const command=args(board);
  denied(await invoke(client,{...command,operation:"dataset.delete.v1"}));
  denied(await invoke(client,{...command,input:{...command.input,actor_id:owner.identity.accountId}}));
  assert.deepEqual(counts(await snapshot(board,op)),zero);
  const created=success(await invoke(client,command));assert.equal(created.replayed,false);
  const replay=success(await invoke(client,command));assert.deepEqual(replay,{...created,replayed:true});
  denied(await invoke(client,{...command,input:{...command.input,name:"Conflicting name"}}),"CATALOG_REQUEST_ID_CONFLICT");
  assert.deepEqual(grantState(consent.grant.id),{version:1,revoked:false,leases:0,pending:false});
  const native=await nativeRead(op,board,created);
  await op.screenshot({path:join(evidence,"native-grid.png")});
  const stored=await snapshot(board,op);
  assert.deepEqual(counts(stored),expected);
  const receipt=stored.typedCatalogReceipts[0],event=stored.typedCatalogEvents[0];
  assert.equal(receipt.actorId,owner.identity.accountId);assert.equal(receipt.requestId,command.input.request_id);
  assert.equal(receipt.id,created.receiptId);assert.equal(event.id,created.eventId);assert.equal(event.receiptId,receipt.id);
  assert.equal(stored.typedDatasets[0].id,created.datasetId);assert.equal(stored.typedFields[0].id,created.fieldId);assert.equal(stored.typedViews[0].id,created.defaultViewId);
  stage="restart readback and original SDK replay";
  const again=success(await invoke(client,command));assert.deepEqual(again,replay);
  const afterRestart=await nativeRead(op,board,created);assert.deepEqual(afterRestart,native);
  await op.screenshot({path:join(evidence,"native-grid-after-restart.png")});
  stage="disable MCP alone with original grant still live";
  await switchProfile("0");await checkScopes(false);
  assert.equal(await listed(client),false);denied(await invoke(client,args(board)));
  assert.deepEqual(await nativeRead(op,board,created),native);
  assert.deepEqual(await snapshot(board,op),stored);
  stage="re-enable and disconnect exact native Settings grant";
  await switchProfile("1");await checkScopes(true);
  assert.equal(await listed(client),true);
  await op.goto(origin+"/settings");
  const settings=op.getByRole("listitem").filter({hasText:"Client "+consent.clientId});
  await expect(settings.getByRole("button",{name:"Disconnect",exact:true})).toBeEnabled(options);
  op.once("dialog",dialog=>dialog.accept());
  const disconnectResponse=op.waitForResponse(r=>r.url().endsWith("/account/connected-apps/revoke")&&r.request().method()==="POST");
  await settings.getByRole("button",{name:"Disconnect",exact:true}).click();
  await expect(settings.getByRole("button",{name:"Disconnected",exact:true})).toBeDisabled(options);
  const disconnected=await disconnectResponse;assert.equal(disconnected.status(),200);
  assert.deepEqual(grantState(consent.grant.id),{version:2,revoked:true,leases:0,pending:false});
  const fresh=args(board,randomUUID(),"Must not create after disconnect");
  await assert.rejects(()=>invoke(client,fresh),error=>error instanceof StreamableHTTPError&&error.code===401);
  const independent=success(await oldClient.callTool({name:"read_board",arguments:{board_id:board}}));assert.equal(independent.board_id,board);
  assert.deepEqual(await snapshot(board,op),stored);
  assert.deepEqual(await nativeRead(op,board,created),native);
  assert.equal((await api(op,"me")).body.accountId,owner.identity.accountId);
  // Same revoked grant after another restart: still a real HTTP 401.
  await assert.rejects(()=>invoke(client,args(board)),error=>error instanceof StreamableHTTPError&&error.code===401);
  await save("persistent-mcp-table-create-trace",{profile:"persistent HTTPS local fixture",qaFlags:false,sharing:false,
    initial:zero,oldGrantDenied:true,missingWriteDenied:true,viewerDenied:true,wrongBoardDenied:true,unsupportedOperationDenied:true,
    consentedScopes:scope.split(" "),discovery:tools,created,replay,native,afterRestart,identicalRetry:true,writerPreserved:true,
    offDiscoveryAbsent:true,offCachedDenied:true,disconnectStatus:200,postDisconnectHttp:401,postRestartDisconnectHttp:401,
    grant:grantState(consent.grant.id),independentClientUsable:true,postDisconnectCounts:counts(stored),unchanged:true,installedClientTested:false});
  console.log("PERSISTENT_MCP_TABLE_CREATE_PASS",JSON.stringify({created,replay,native,afterRestart,disconnectStatus:200,postDisconnectHttp:401,counts:counts(stored)}));
}


/** Three passkey sessions; exercise the real native editor and the same authority. */
async function runNativeRowEditing(board,owner,editor,viewer){
  const op=owner.page,ep=editor.page,vp=viewer.page,url=origin+"/boards/"+board;
  const opened=async page=>{await page.bringToFront();await page.goto(url);await page.getByRole("button",{name:"Open board Data"}).click();};
  const allRows=page=>page.getByRole("button",{name:"Open saved view All rows",exact:true});
  const edit=page=>grid(page).getByRole("button",{name:"Edit row",exact:true});
  const draft=page=>page.getByRole("textbox",{name:"Edit row Title",exact:true});
  const submit=page=>page.getByRole("button",{name:"Save row",exact:true});
  const patchResponse=page=>page.waitForResponse(r=>r.url().endsWith("/records/rows/patch")&&r.request().method()==="POST");
  const people=[owner,editor,viewer];
  assert.equal(new Set(people.map(p=>p.identity.accountId)).size,3);
  stage="row editing owner creates primary text table and row";
  await opened(op);
  stage="row editing fill table name";
  await op.getByLabel("Table name",{exact:true}).fill("Native row edit proof");
  const create=op.waitForResponse(r=>r.url().endsWith("/records/tables/create")&&r.request().method()==="POST");
  stage="row editing click create table";
  await op.getByRole("button",{name:"Create table",exact:true}).click();
  const createdResponse=await create;assert.equal(createdResponse.status(),201);
  const created=await createdResponse.json();
  stage="row editing fill initial row";
  await op.getByLabel("New row Title",{exact:true}).fill("Original row");
  const add=op.waitForResponse(r=>r.url().endsWith("/records/rows/create")&&r.request().method()==="POST");
  stage="row editing click add row";
  await op.getByRole("button",{name:"Add row",exact:true}).click();
  const added=await add;assert.equal(added.status(),201);
  const row=await added.json();
  await expect(grid(op).getByRole("cell",{name:"Original row",exact:true})).toBeVisible(options);
  const ref={board_id:board,dataset_id:created.datasetId,view_id:created.defaultViewId};
  const payload={board_id:board,dataset_id:created.datasetId,record_id:row.recordId,
    field_id:created.fieldId,schema_version:created.schemaVersion,expected_version:1,value:"Unauthorized",request_id:randomUUID()};
  const canonical=async()=>{
    const response=await api(op,"records/views/owner-query",{...ref,page_size:1});
    assert.equal(response.status,200);assert.equal(response.body.rows.length,1);return response.body.rows[0];
  };
  await op.keyboard.press("Escape");
  async function invite(person,role){
    await op.bringToFront();await op.goto(url);await op.getByRole("button",{name:"Share this board"}).click();
    const dialog=op.getByRole("dialog");
    await dialog.getByRole("radio",{name:role==="editor"?"Edit":"View",exact:true}).click();
    await dialog.getByRole("button",{name:"Create link",exact:true}).click();
    const link=await dialog.getByLabel("Invitation link").inputValue();
    assert.equal(new URL(link).origin,origin);
    await dialog.getByRole("button",{name:"Close",exact:true}).click();
    assert.equal((await api(person.page,"records/editable-views?board_id="+board)).status,403);
    await person.page.bringToFront();await person.page.goto(link);
    const review=person.page.getByRole("button",{name:"Review invitation",exact:true});
    if(await review.isVisible())await review.click();
    await person.page.getByRole("button",{name:"Accept invitation",exact:true}).click();
    await expect(person.page).toHaveURL(url,options);
    const identity=await api(person.page,"canvas?board_id="+board);
    assert.equal(identity.body.role,role==="editor"?"member":"viewer");
  }
  stage="row editing direct board membership";
  await invite(editor,"editor");await invite(viewer,"viewer");
  await expect(vp.getByRole("button",{name:"Open board Data"})).toHaveCount(0,options);
  assert.equal((await api(vp,"records/editable-views?board_id="+board)).status,403);
  assert.equal((await api(vp,"records/editable-view-query",{...ref,page_size:1})).status,403);
  assert.equal((await api(vp,"records/rows/patch",payload)).status,403);
  assert.equal((await api(ep,"records/views?board_id="+board)).status,403);
  assert.equal((await api(ep,"records/views/owner-query",{...ref,page_size:1})).status,403);
  assert.equal((await api(op,"records/patch",{})).status,404);
  assert.equal((await canonical()).version,1);

  stage="Editor saves a valid native row change";
  await opened(ep);await allRows(ep).click();
  await expect(ep.getByRole("button",{name:"Create table",exact:true})).toHaveCount(0);
  await expect(ep.getByRole("button",{name:"Add row",exact:true})).toHaveCount(0);
  await expect(ep.getByRole("button",{name:"Save view",exact:true})).toHaveCount(0);
  await edit(ep).click();await draft(ep).fill("Editor saved text");
  const firstPatch=patchResponse(ep);await submit(ep).click();
  const first=await firstPatch;assert.equal(first.status(),200);
  const committed=await first.json();
  assert.equal(committed.recordId,row.recordId);assert.equal(committed.previousVersion,1);
  assert.equal(committed.version,2);assert.equal(committed.updatedBy,editor.identity.accountId);
  await expect(ep.getByText("Row updated.",{exact:true})).toBeVisible(options);
  await expect(grid(ep).getByRole("cell",{name:"Editor saved text",exact:true})).toBeVisible(options);
  assert.equal((await canonical()).cells[created.fieldId],"Editor saved text");
  await ep.screenshot({path:join(evidence,"native-row-editor-saved.png")});
  console.log("NATIVE_ROW_EDITOR_SAVE_PASS");

  // Check durability while the Editor is still the latest writer, before
  // any Owner patch can conceal an attribution or persistence regression.
  stage="Editor revision 2 survives same-store authority restart";
  const beforeRestart=await canonical();
  assert.equal(beforeRestart.id,row.recordId);assert.equal(beforeRestart.version,2);
  assert.equal(beforeRestart.cells[created.fieldId],"Editor saved text");
  const originalRoot=storeRoot,originalPid=backend.child.pid;
  await ep.goto("about:blank");await vp.goto("about:blank");
  // snapshot gracefully closes the old authority, opens the same durable
  // Jazz store independently for read-only inspection, then starts a new
  // authority. The ordinary Owner view deliberately omits writer metadata.
  const persisted=await snapshot(board,op);
  assert.equal(storeRoot,originalRoot);assert.notEqual(backend.child.pid,originalPid);
  assert.equal(persisted.typedRecords.length,1);
  const stored=persisted.typedRecords[0];
  assert.equal(stored.id,row.recordId);assert.equal(stored.datasetId,created.datasetId);
  assert.equal(stored.version,2);assert.equal(stored.updatedBy,editor.identity.accountId);
  assert.equal(stored.cells[created.fieldId],"Editor saved text");
  assert.ok(persisted.typedPatchReceipts.some(x=>x.id===committed.receiptId));
  assert.ok(persisted.typedPatchEvents.some(x=>x.id===committed.eventId));
  await opened(op);await allRows(op).click();
  await expect(grid(op)).toHaveAttribute("data-dataset-id",created.datasetId,options);
  await expect(grid(op).locator("[data-record-id]")).toHaveAttribute("data-record-id",row.recordId,options);
  await expect(grid(op).getByRole("cell",{name:"Editor saved text",exact:true})).toBeVisible(options);
  assert.deepEqual(await canonical(),beforeRestart);
  await edit(op).click();
  await expect(op.getByText("Saved value at revision 2",{exact:true})).toBeVisible(options);
  await op.screenshot({path:join(evidence,"native-row-owner-after-restart.png")});
  await op.getByRole("button",{name:"Cancel edit",exact:true}).click();
  assert.deepEqual(await canonical(),beforeRestart,"Owner inspection must not mutate the row");
  const restart={sameStore:true,oldAuthorityExited:true,newAuthority:true,
    recordId:stored.id,datasetId:stored.datasetId,version:stored.version,
    value:stored.cells[created.fieldId],writer:stored.updatedBy,editorAttributionPreserved:true,
    receiptPreserved:true,eventPreserved:true,ownerNativeDataConfirmed:true};
  await save("native-row-editor-restart-trace",restart);
  console.log("NATIVE_ROW_EDITOR_RESTART_PASS");
  await vp.goto(url);
  await opened(ep);await allRows(ep).click();
  await expect(grid(ep).getByRole("cell",{name:"Editor saved text",exact:true})).toBeVisible(options);

  stage="two authenticated sessions conflict on the same row";
  await edit(ep).click();await draft(ep).fill("Unsaved Editor draft");
  await opened(op);await allRows(op).click();await edit(op).click();
  await draft(op).fill("Owner concurrent change");
  const secondPatch=patchResponse(op);await submit(op).click();
  const second=await secondPatch;assert.equal(second.status(),200);
  const winner=await second.json();
  assert.equal(winner.previousVersion,2);assert.equal(winner.version,3);
  assert.equal(winner.updatedBy,owner.identity.accountId);
  await expect(grid(op).getByRole("cell",{name:"Owner concurrent change",exact:true})).toBeVisible(options);
  await ep.bringToFront();const stalePatch=patchResponse(ep);await submit(ep).click();
  const stale=await stalePatch;assert.equal(stale.status(),409);
  assert.equal((await stale.json()).error,"VERSION_CONFLICT");
  await expect(ep.getByText(/Another session changed this row/)).toBeVisible(options);
  await expect(draft(ep)).toHaveValue("Unsaved Editor draft");
  await expect(submit(ep)).toBeDisabled();
  await expect(grid(ep).getByRole("cell",{name:"Owner concurrent change",exact:true})).toBeVisible(options);
  const after=await canonical();
  assert.equal(after.id,row.recordId);assert.equal(after.version,3);
  assert.equal(after.cells[created.fieldId],"Owner concurrent change");
  await ep.screenshot({path:join(evidence,"native-row-conflict-draft.png")});
  await edit(ep).click();
  await expect(draft(ep)).toHaveValue("Unsaved Editor draft");
  await expect(submit(ep)).toBeEnabled(options);
  await expect(ep.getByText("Saved value at revision 3",{exact:true})).toBeVisible(options);
  assert.deepEqual(await canonical(),after,"review is not a write");
  await ep.screenshot({path:join(evidence,"native-row-conflict-review.png")});
  console.log("NATIVE_ROW_CONFLICT_DRAFT_PASS");
  stage="row editing denied Viewer and downgraded Editor";
  assert.equal((await api(vp,"records/rows/patch",{...payload,expected_version:3,request_id:randomUUID()})).status,403);
  await diagnostics.step(op,"Owner downgrade Editor: bring board to front",null,()=>op.bringToFront());
  await diagnostics.step(op,"Owner downgrade Editor: dismiss Data with Escape",null,()=>op.keyboard.press("Escape"));
  const share=op.getByRole("button",{name:"Share this board"});
  await diagnostics.step(op,"Owner downgrade Editor: click Share this board",share,()=>share.click());
  const role=op.getByRole("dialog").getByRole("listitem").filter({hasText:editor.identity.accountId.slice(0,8)}).getByRole("combobox");
  await diagnostics.step(op,"Owner downgrade Editor: confirm role selector is member",role,()=>expect(role).toHaveValue("member",options));
  const confirmDowngrade=diagnostics.acceptNextDialog(op,"Owner downgrade Editor: accept confirmation dialog");
  const downgraded=op.waitForResponse(r=>r.url().endsWith("/members/role")&&r.request().method()==="POST");
  // Observe the response promise immediately, even if the control itself times out.
  void downgraded.catch(()=>{});
  await diagnostics.step(op,"Owner downgrade Editor: select Viewer",role,()=>role.selectOption("viewer"));
  await confirmDowngrade();
  await diagnostics.step(op,"Owner downgrade Editor: verify role response",null,async()=>assert.equal((await downgraded).status(),200));
  await diagnostics.step(ep,"Downgraded Editor: verify denied row write",null,async()=>{
    assert.equal((await api(ep,"records/rows/patch",{...payload,expected_version:3,request_id:randomUUID()})).status,403);
  });
  assert.deepEqual(await canonical(),after);
  await save("native-row-edit-trace",{recordId:row.recordId,firstVersion:1,editorVersion:2,winnerVersion:3,
    editorSaved:true,editorWriterConfirmed:true,restart,otherWriterConfirmed:true,conflictStatus:409,
    otherValuePreserved:true,draftRetained:true,explicitReviewRequired:true,viewerDenied:403,downgradedDenied:403,
    oldQaPatchDisabled:true,editorOwnerRoutesDenied:true,engine:browser.version()});
  console.log("NATIVE_ROW_EDITING_PASS");
}

async function runNarrowChrome(board,owner){
  const page=owner.page, results=[];
  const hit=async(locator,atLeft=false)=>locator.evaluate((el,left)=>{
    const r=el.getBoundingClientRect();
    const x=left?r.left+Math.min(8,r.width/2):r.left+r.width/2;
    return el.contains(document.elementFromPoint(x,r.top+r.height/2));
  },atLeft);
  const inside=(r,width)=>r.x>=-1&&r.x+r.width<=width+1;
  const overlaps=(a,b)=>a.x<b.x+b.width-1&&a.x+a.width>b.x+1&&a.y<b.y+b.height-1&&a.y+a.height>b.y+1;
  // The same Jazz-enabled bundle must still render the signed-out local layout.
  const localContext=await browser.newContext({viewport:{width:360,height:850},ignoreHTTPSErrors:true,serviceWorkers:"block"});
  try{
    stage="signed-out local board with long title at 360 CSS px";
    const local=await localContext.newPage();
    await local.goto(origin+"/local");
    assert.equal((await api(local,"me")).body.signedIn,false);
    assert.equal(await local.evaluate(()=>innerWidth),360);
    const group=local.getByRole("list",{name:"On this device"});
    await group.getByText("New Board",{exact:true}).click();
    await expect(local).toHaveURL(/\/local\/.+/,options);
    const boardUrl=local.url(),longTitle="Long local board title for narrow mobile viewport acceptance";
    await local.goto(origin+"/local");
    await group.getByRole("heading",{name:"Untitled board"}).dispatchEvent("dblclick");
    const input=group.getByRole("textbox");
    await input.fill(longTitle);await input.press("Enter");
    await expect(group.getByText(longTitle,{exact:true})).toBeVisible(options);
    await local.goto(boardUrl);
    const title=local.getByRole("navigation",{name:"Breadcrumb"}).getByText(longTitle,{exact:true});
    const badge=local.getByText("On device",{exact:true});
    const toolbar=local.getByRole("toolbar",{name:"Board toolbar"});
    for(const c of [title,badge,toolbar])await expect(c).toBeVisible(options);
    await expect(local.getByRole("button",{name:"Sign out",exact:true})).toHaveCount(0,options);
    const rects=await Promise.all([title,badge,toolbar].map(c=>c.boundingBox()));
    assert.ok(rects.every(r=>r&&inside(r,360)),"local controls outside viewport");
    for(let i=0;i<rects.length;i++)for(let j=i+1;j<rects.length;j++)assert.ok(!overlaps(rects[i],rects[j]),"local controls overlap");
    await local.screenshot({path:join(evidence,"local-long-title-360.png"),animations:"disabled"});
    await toolbar.getByRole("button",{name:"More actions",exact:true}).click();
    await expect(local.getByRole("menu")).toBeVisible(options);
    await local.screenshot({path:join(evidence,"local-more-360.png"),animations:"disabled"});
    await local.keyboard.press("Escape");
    await expect(local.getByRole("menu")).toHaveCount(0,options);
    await save("local-chrome-360-trace",{width:360,signedIn:false,longTitle:true,noOverlap:true,menuOpened:true,menuDismissed:true,engine:browser.version()});
    console.log("LOCAL_LONG_TITLE_360_PASS");
  }finally{await localContext.close();}
  for(const lang of ["en","ru"]){
    if(lang==="ru"){
      await page.goto(origin+"/settings");
      await page.getByRole("combobox",{name:"Interface language"}).selectOption("ru");
      const change=page.waitForResponse(r=>r.url().endsWith("/account/preferences")&&r.request().method()==="PATCH");
      await page.getByRole("button",{name:"Save locale preference",exact:true}).click();
      assert.equal((await change).status(),200);
    }
    for(const width of [430,360,1440]){
      stage="board chrome "+lang+" "+width;
      await page.setViewportSize({width,height:850});
      await page.goto(origin+"/boards/"+board);
      await expect(page.locator("html")).toHaveAttribute("lang",lang,options);
      const back=page.getByRole("link",{name:/^← (Boards|Доски)$/});
      const logout=page.getByRole("button",{name:lang==="ru"?"Выйти":"Sign out",exact:true});
      const data=page.getByRole("button",{name:lang==="ru"?"Открыть данные доски":"Open board Data"});
      const share=page.getByRole("button",{name:lang==="ru"?"Поделиться":"Share this board"});
      const toolbar=page.getByRole("toolbar",{name:"Board toolbar"});
      const controls=[back,logout,data,share,toolbar];
      for(const control of controls)await expect(control).toBeVisible(options);
      await page.screenshot({path:join(evidence,"chrome-"+lang+"-"+width+".png"),animations:"disabled"});
      const rects=await Promise.all(controls.map(c=>c.boundingBox()));
      assert.ok(rects.every(r=>r&&inside(r,width)),"board chrome extends beyond viewport");
      for(let i=0;i<rects.length;i++)for(let j=i+1;j<rects.length;j++)assert.ok(!overlaps(rects[i],rects[j]),"board controls overlap: "+i+"/"+j);
      for(const control of controls.slice(0,4))await expect.poll(()=>hit(control),options).toBe(true);
      const more=toolbar.getByRole("button",{name:lang==="ru"?"Другие действия":"More actions",exact:true});
      await more.scrollIntoViewIfNeeded();
      await expect.poll(()=>hit(more),options).toBe(true);
      if(width===360){
        assert.equal(await page.evaluate(()=>innerWidth),360);
        const change=toolbar.getByRole("button",{name:"Change view"});
        await change.click();
        await page.getByRole("menuitem",{name:"Files",exact:true}).click();
        await expect(change).toContainText("Files",options);
        await change.click();
        await page.getByRole("menuitem",{name:"Board",exact:true}).click();
        await expect(change).toContainText("Board",options);
        await more.click();
        await expect(page.getByRole("menu")).toBeVisible(options);
        await page.screenshot({path:join(evidence,"more-menu-"+lang+"-360.png"),animations:"disabled"});
        await page.keyboard.press("Escape");
        await expect(page.getByRole("menu")).toHaveCount(0,options);
      }
      if(width===430){
        const label=lang==="ru"?"Другие действия":"More actions";
        const labels=lang==="ru"?["Значки","Изображения","Вложенная доска","Документ","Песочница кода","Апплет"]:["Icons","Images","Sub-board","Document","Code sandbox","Applet"];
        await more.hover();
        await expect(page.getByRole("tooltip")).toHaveText(label,options);
        await page.screenshot({path:join(evidence,"more-tooltip-"+lang+"-430.png"),animations:"disabled"});
        await more.focus();
        await more.press("Enter");
        const menu=page.getByRole("menu");
        await expect(menu).toBeVisible(options);
        const items=menu.getByRole("menuitem");
        await expect(items).toHaveCount(6);
        for(let i=0;i<labels.length;i++)await expect(items.nth(i).locator("span").first()).toHaveText(labels[i],options);
        await expect(items.nth(0)).toContainText("G");
        await expect(items.nth(1)).toContainText("I");
        const bounds=await menu.boundingBox();
        assert.ok(bounds&&inside(bounds,width)&&bounds.y>=0&&bounds.y+bounds.height<=850,"overflow menu outside viewport");
        await page.screenshot({path:join(evidence,"more-menu-"+lang+"-430.png"),animations:"disabled"});
        await page.keyboard.press("Escape");
        await expect(menu).toHaveCount(0,options);
        await expect(more).toBeFocused();
      }
      await data.click();
      const sheet=page.locator('[data-slot="sheet-title"]');
      await expect(sheet).toBeVisible(options);
      await expect.poll(()=>hit(sheet,true),options).toBe(true);
      await page.screenshot({path:join(evidence,"data-"+lang+"-"+width+".png"),animations:"disabled"});
      await page.keyboard.press("Escape");
      await expect(sheet).toHaveCount(0,options);
      await share.click();
      const dialog=page.locator('[data-slot="dialog-title"]');
      await expect(dialog).toBeVisible(options);
      await expect.poll(()=>hit(dialog,true),options).toBe(true);
      await page.screenshot({path:join(evidence,"share-"+lang+"-"+width+".png"),animations:"disabled"});
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0,options);
      results.push({lang,width,controlsInside:true,noOverlap:true,controlsReachable:true,modalTitlesReachable:true});
    }
  }
  await save("sashai-narrow-chrome-trace",{profile:"persistent local HTTPS",qaFlags:false,results});
  console.log("SASHAI_NARROW_CHROME_PASS",JSON.stringify(results));
}

async function runPresentation(board,owner,recipient){
  const op=owner.page,rp=recipient.page,boardUrl=origin+"/boards/"+board;
  const scope="board:read board:write table:create";
  const setLocale=async(page,value,language)=>{
    const oldLanguage=await page.locator("html").getAttribute("lang");
    const russian=oldLanguage==="ru";
    const change=page.waitForResponse(r=>r.url().endsWith("/account/preferences")&&r.request().method()==="PATCH");
    await page.getByRole("combobox",{name:russian?"Язык интерфейса":"Interface language"}).selectOption(value);
    await page.getByRole("button",{name:russian?"Сохранить язык":"Save locale preference",exact:true}).click();
    const response=await change;assert.equal(response.status(),200);
    const saved=await response.json();assert.equal(saved.locale,value==="ru"?"ru-RU":"en");
    await expect(page.locator("html")).toHaveAttribute("lang",language,options);
    await expect(page.getByText(language==="ru"?"Язык сохранён.":"Locale preference saved.",{exact:true})).toBeVisible(options);
    return saved;
  };
  stage="English title and profile; select Russian";
  await op.goto(origin+"/boards");
  await expect(op).toHaveTitle("SashAI");
  await expect(op.locator('meta[name="apple-mobile-web-app-title"]')).toHaveAttribute("content","SashAI");
  await expect(op.getByRole("link",{name:"Account settings"})).toBeVisible(options);
  assert.match(owner.identity.name,/^SashAI /);
  await op.screenshot({animations:"disabled",path:join(evidence,"boards-en.png")});
  await op.goto(origin+"/settings");
  await expect(op.getByLabel("Preferred locale (BCP 47)")).toHaveValue("en");
  await op.screenshot({animations:"disabled",path:join(evidence,"settings-en.png")});
  const russian=await setLocale(op,"ru","ru");
  await expect(op.getByLabel("Предпочитаемый язык (BCP 47)")).toHaveValue("ru-RU");
  await expect(op.getByText("Профиль",{exact:true})).toBeVisible();
  await op.screenshot({animations:"disabled",path:join(evidence,"settings-ru.png")});
  await op.reload();
  await expect(op.locator("html")).toHaveAttribute("lang","ru",options);
  await expect(op.getByLabel("Предпочитаемый язык (BCP 47)")).toHaveValue("ru-RU");
  // Independent account remains English; no origin-wide locale cache.
  await rp.goto(origin+"/settings");await expect(rp.getByLabel("Preferred locale (BCP 47)")).toHaveValue("en");
  await expect(rp.locator("html")).toHaveAttribute("lang","en");
  stage="Russian real OAuth and scoped table create";
  const consent=await authorize(owner,board,scope,"SashAI presentation RU","ru");
  const client=await connect(consent);
  assert.equal(await listed(client),true);
  const command=args(board,randomUUID(),"Presentation table");
  const created=success(await invoke(client,command));assert.equal(created.replayed,false);
  const open=async(page,lang)=>{
    await page.goto(boardUrl);
    await expect(page.locator("html")).toHaveAttribute("lang",lang,options);
    await page.getByRole("button",{name:lang==="ru"?"Открыть данные доски":"Open board Data"}).click();
    const data=page.getByRole("region",{name:lang==="ru"?"Данные доски":"Board Data"});
    await expect(data.getByRole("heading",{name:"Presentation table",exact:true})).toBeVisible(options);
    await data.getByRole("button",{name:lang==="ru"?"Открыть сохранённое представление All rows":"Open saved view All rows"}).click();
    const table=page.getByRole("table",{name:lang==="ru"?"Записи сохранённого представления":"Saved view records"});
    await expect(table).toHaveAttribute("data-dataset-id",created.datasetId);
    await expect(table).toHaveAttribute("data-view-id",created.defaultViewId);
    await expect(table.getByRole("columnheader",{name:"Title",exact:true})).toHaveAttribute("data-field-id",created.fieldId);
    return {data,table};
  };
  let {data,table}=await open(op,"ru");
  const rowValue="Demo — исходный текст";
  const rowResponse=op.waitForResponse(r=>r.url().endsWith("/records/rows/create")&&r.request().method()==="POST");
  await data.getByLabel("Новая строка: Title",{exact:true}).fill(rowValue);
  await data.getByRole("button",{name:"Добавить строку",exact:true}).click();
  const added=await rowResponse;assert.equal(added.status(),201);
  const row=await added.json();assert.equal(added.request().postDataJSON().value,rowValue);
  assert.equal(added.request().postDataJSON().dataset_id,created.datasetId);
  await expect(table.getByRole("cell",{name:rowValue,exact:true})).toBeVisible(options);
  await expect(data.getByText("Найдено записей: 1",{exact:true})).toBeVisible();
  await data.getByLabel("Название сохранённого представления",{exact:true}).fill("Demo items");
  await data.getByLabel("Title начинается с",{exact:true}).fill("Demo");
  const savedResponse=op.waitForResponse(r=>r.url().endsWith("/records/views/create")&&r.request().method()==="POST");
  await data.getByRole("button",{name:"Сохранить представление",exact:true}).click();
  const saved=await savedResponse;assert.equal(saved.status(),201);const view=(await saved.json()).viewId;
  await expect(table).toHaveAttribute("data-view-id",view);
  await expect(table.getByRole("cell",{name:rowValue,exact:true})).toBeVisible();
  await op.screenshot({animations:"disabled",path:join(evidence,"data-ru.png")});
  await op.keyboard.press("Escape");
  stage="Russian Share and copied link, independent English recipient";
  await op.getByRole("button",{name:"Поделиться",exact:true}).click();
  await expect(op.getByRole("region",{name:"Ссылки на сохранённые представления"})).toBeVisible(options);
  await op.screenshot({animations:"disabled",path:join(evidence,"share-ru-header.png")});
  const group=op.getByRole("group",{name:"Поделиться представлением Demo items"});
  const shareResponse=op.waitForResponse(r=>r.url().endsWith("/records/views/share")&&r.request().method()==="POST");
  await group.getByRole("button",{name:"Создать ссылку на представление",exact:true}).click();
  const shareReply=await shareResponse;assert.equal(shareReply.status(),201);const share=await shareReply.json();
  await group.getByRole("button",{name:"Копировать ссылку на представление",exact:true}).click();
  await expect(group.getByText("Ссылка на представление скопирована.",{exact:true})).toBeVisible(options);
  const copied=await op.evaluate(()=>navigator.clipboard.readText());
  const u=new URL(copied);assert.equal(u.pathname,"/shared-view/"+board+"/"+created.datasetId+"/"+view);
  assert.equal(new URLSearchParams(u.hash.slice(1)).get("share"),share.shareToken);
  await group.scrollIntoViewIfNeeded();
  await op.screenshot({animations:"disabled",path:join(evidence,"share-ru.png")});
  await op.keyboard.press("Escape");
  await rp.goto(copied,{waitUntil:"domcontentloaded"});
  await expect(rp.locator("html")).toHaveAttribute("lang","en");
  await expect(rp.getByRole("table",{name:"Saved view records"}).getByRole("cell",{name:rowValue,exact:true})).toBeVisible(options);
  assert.deepEqual((await api(rp,"boards")).body.boards,[]);
  stage="restart with Russian preserved; read exact unchanged objects";
  await rp.goto("about:blank");
  const before=await snapshot(board,op);
  assert.deepEqual(counts(before),{...one,typedViews:2});
  assert.deepEqual(before.typedRecords.map(x=>x.cells[created.fieldId]),[rowValue]);
  await op.goto(origin+"/settings");
  await expect(op.locator("html")).toHaveAttribute("lang","ru",options);
  await expect(op.getByLabel("Предпочитаемый язык (BCP 47)")).toHaveValue("ru-RU");
  await op.screenshot({animations:"disabled",path:join(evidence,"settings-ru-after-restart.png")});
  ({data,table}=await open(op,"ru"));
  await expect(table.getByRole("cell",{name:rowValue,exact:true})).toBeVisible();
  await op.screenshot({animations:"disabled",path:join(evidence,"data-ru-after-restart.png")});
  await op.keyboard.press("Escape");
  stage="switch back to English and observe English consent";
  await op.goto(origin+"/settings");
  await expect(op.locator("html")).toHaveAttribute("lang","ru",options);
  const english=await setLocale(op,"en","en");
  await op.reload();
  await expect(op.getByLabel("Preferred locale (BCP 47)")).toHaveValue("en");
  await expect(op.locator("html")).toHaveAttribute("lang","en");
  const englishConsent=await authorize(owner,board,scope,"SashAI presentation EN","en");
  assert.equal(englishConsent.board,consent.board);
  ({data,table}=await open(op,"en"));
  await expect(table.getByRole("cell",{name:rowValue,exact:true})).toBeVisible();
  await op.screenshot({animations:"disabled",path:join(evidence,"data-en-restored.png")});
  await op.keyboard.press("Escape");
  await op.getByRole("button",{name:"Share this board"}).click();
  await expect(op.getByRole("region",{name:"Saved view links"})).toBeVisible();
  await op.screenshot({animations:"disabled",path:join(evidence,"share-en-restored.png")});
  await op.keyboard.press("Escape");
  assert.deepEqual(await snapshot(board,op),before);
  stage="unsupported locale fallback and account isolation";
  await op.goto(origin+"/settings");
  await expect(op.getByLabel("Preferred locale (BCP 47)")).toHaveValue("en");
  await op.getByLabel("Preferred locale (BCP 47)").fill("fr-FR");
  const unsupported=op.waitForResponse(r=>r.url().endsWith("/account/preferences")&&r.request().method()==="PATCH");
  await op.getByRole("button",{name:"Save locale preference"}).click();
  assert.equal((await unsupported).status(),200);
  await expect(op.getByText("Locale preference saved.",{exact:true})).toBeVisible();
  await op.reload();
  await expect(op.getByLabel("Preferred locale (BCP 47)")).toHaveValue("fr-FR");
  await expect(op.locator("html")).toHaveAttribute("lang","en");
  await op.getByRole("combobox",{name:"Interface language"}).selectOption("en");
  await op.getByRole("button",{name:"Save locale preference"}).click();
  await expect(op.getByText("Locale preference saved.",{exact:true})).toBeVisible();
  assert.equal((await api(op,"account/profile")).body.locale,"en");
  await rp.goto(copied,{waitUntil:"domcontentloaded"});
  await expect(rp.getByRole("table",{name:"Saved view records"}).getByRole("cell",{name:rowValue,exact:true})).toBeVisible();
  await rp.screenshot({animations:"disabled",path:join(evidence,"recipient-en.png")});
  await rp.goto(origin+"/settings");
  await expect(rp.getByLabel("Preferred locale (BCP 47)")).toHaveValue("en");
  await setLocale(rp,"ru","ru");
  await rp.goto(copied,{waitUntil:"domcontentloaded"});
  await expect(rp.locator("html")).toHaveAttribute("lang","ru",options);
  await expect(rp.getByRole("heading",{name:"Общее сохранённое представление",exact:true})).toBeVisible(options);
  await expect(rp.getByRole("table",{name:"Записи сохранённого представления"}).getByRole("cell",{name:rowValue,exact:true})).toBeVisible(options);
  await rp.screenshot({animations:"disabled",path:join(evidence,"recipient-ru.png")});
  assert.equal((await api(op,"account/profile")).body.locale,"en");
  await save("sashai-presentation-trace",{profile:"persistent local HTTPS",qaFlags:false,oneBoard:true,oneStore:true,
    title:"SashAI",mobileTitle:"SashAI",newAccountBrand:"SashAI",scope:scope.split(" "),board,created,viewId:view,rowId:row.recordId,rowValue,
    russian:{locale:russian.locale,version:russian.version,reload:true,restart:true,settings:true,data:true,share:true,consent:true},
    english:{locale:english.locale,version:english.version,restored:true,reload:true,data:true,share:true,consent:true},
    unsupportedLocaleFallback:true,independentAccountEnglish:true,recipientRussian:true,ownerEnglishWhileRecipientRussian:true,unchangedUserContent:true,unchangedCatalogAfterRestart:true,
    actualClipboard:true,exactConsentScopesBothLanguages:true,counts:counts(before),installedClientTested:false,publicDeployment:false});
  console.log("SASHAI_PRESENTATION_PASS",JSON.stringify({board,datasetId:created.datasetId,viewId:view,counts:counts(before),russian:russian.locale,english:english.locale}));
}


/** Backup/restore of a beta.5 store, not another alpha.69 upgrade proof.
 * Same origin and authenticator, distinct private directory, no live peers.
 * Uses the documented copy helper and direct Node start command. */
async function runRestoreRehearsal(board,owner,recipient){
  const op=owner.page,rp=recipient.page,boardUrl=origin+"/boards/"+board;
  const open=async()=>{
    await op.goto(boardUrl);
    await op.getByRole("button",{name:"Open board Data"}).click();
    const data=op.getByRole("region",{name:"Board Data"});
    await expect(data).toBeVisible(options);
    return data;
  };
  stage="restore fixture seed native table and row";
  let data=await open();
  await data.getByLabel("Table name",{exact:true}).fill("Restore rehearsal");
  const createdResponse=op.waitForResponse(r=>r.url().endsWith("/records/tables/create")&&r.request().method()==="POST");
  await data.getByRole("button",{name:"Create table",exact:true}).click();
  const reply=await createdResponse;assert.equal(reply.status(),201);
  const created=await reply.json();
  await expect(grid(op)).toHaveAttribute("data-dataset-id",created.datasetId,options);
  const rowValue="Beta.5 stopped-store restore";
  const rowResponse=op.waitForResponse(r=>r.url().endsWith("/records/rows/create")&&r.request().method()==="POST");
  await data.getByLabel("New row Title",{exact:true}).fill(rowValue);
  await data.getByRole("button",{name:"Add row",exact:true}).click();
  const rowReply=await rowResponse;assert.equal(rowReply.status(),201);
  const row=await rowReply.json();
  await expect(grid(op).getByRole("cell",{name:rowValue,exact:true})).toBeVisible(options);
  await expect(grid(op).locator("[data-record-id]")).toHaveAttribute("data-record-id",row.recordId);
  await rp.goto("about:blank");
  const before=await snapshot(board,op);assert.deepEqual(counts(before),one);
  assert.equal(before.typedRecords[0].updatedBy,owner.identity.accountId);
  assert.equal(before.typedRecords[0].id,row.recordId);
  assert.equal(before.typedCatalogReceipts[0].id,created.receiptId);
  assert.equal(before.typedPatchReceipts[0].id,row.receiptId);

  // Hold a real authenticated canvas read stream open through SIGTERM.
  // This is a separate fetch so the browser's automatic reconnection cannot
  // hide whether the original response actually ended.
  stage="restore with live native read stream";
  await op.goto(boardUrl);
  const stream=await op.evaluate(async boardId=>{
    const response=await fetch("/patchboard-private/api/canvas/stream?board_id="+encodeURIComponent(boardId),
      {headers:{Accept:"text/event-stream"},signal:AbortSignal.timeout(60000)});
    const reader=response.body.getReader();
    window.restoreProbeReader=reader;
    let snapshot="";
    const decoder=new TextDecoder();
    while(!snapshot.includes("event: snapshot")){
      const chunk=await reader.read();
      if(chunk.done)break;
      snapshot+=decoder.decode(chunk.value,{stream:true});
    }
    return {status:response.status,contentType:response.headers.get("content-type"),
      snapshot:snapshot.includes("event: snapshot")};
  },board);
  assert.equal(stream.status,200);assert.match(stream.contentType,/text\/event-stream/);assert.equal(stream.snapshot,true);
  const original=storeRoot,bundle=join(root,"backup"),restored=join(root,"restored");
  const helper=join(patchboard,"scripts/stopped-store-copy.mjs");
  const copy=(operation,src,dst)=>{
    const line=execFileSync(process.execPath,[helper,operation,src,dst],{encoding:"utf8"});
    assert.match(line,/^STOPPED_STORE_COPY_PASS /);
    return JSON.parse(line.trim().slice("STOPPED_STORE_COPY_PASS ".length));
  };
  stage="refuse live-store backup";
  const liveDestination=join(root,"must-not-copy-live");
  assert.throws(()=>execFileSync(process.execPath,[helper,"backup",original,liveDestination],{stdio:"pipe"}),error=>String(error.stderr).includes("Store may be open"));
  await assert.rejects(()=>access(liveDestination),error=>error.code==="ENOENT");
  stage="graceful stop and verified complete backup";
  const start=performance.now();await stopClosedStore();
  const stoppedAt=performance.now();
  // Server exit and stream EOF must precede the stopped-store copy.
  assert.equal(await op.evaluate(async()=>{
    const reader=window.restoreProbeReader;
    for(;;){const chunk=await reader.read();if(chunk.done)return true;}
  }),true);
  await op.goto("about:blank");
  const backup=copy("backup",original,bundle);
  stage="restore new private directory and verify bytes";
  const restoreStart=performance.now(),restore=copy("restore",bundle,restored);
  const copyComplete=performance.now();
  assert.equal(restore.files,backup.files);assert.equal(restore.bytes,backup.bytes);
  storeRoot=restored;
  stage="start beta.5 from restored root";
  await startBackend("1","1","1");
  const healthy=performance.now();
  stage="same Owner passkey and same data after restore";
  // Re-authenticate the copied Owner, not just reuse the restored cookie.
  await op.goto(origin+"/boards");
  await op.getByRole("button",{name:"Sign out",exact:true}).click();
  await expect(op).toHaveURL(origin+"/signin",options);
  await op.getByRole("button",{name:"Sign in with passkey",exact:true}).click();
  await expect(op).toHaveURL(origin+"/boards",options);
  const identity=(await api(op,"me")).body;
  assert.equal(identity.id,owner.identity.id);assert.equal(identity.accountId,owner.identity.accountId);
  await op.getByRole("button",{name:/Persistent catalog rehearsal/}).click();
  await op.getByRole("button",{name:"Open board Data"}).click();
  await op.getByRole("button",{name:"Open saved view All rows",exact:true}).click();
  await expect(grid(op)).toHaveAttribute("data-dataset-id",created.datasetId,options);
  await expect(grid(op)).toHaveAttribute("data-view-id",created.defaultViewId);
  await expect(grid(op).getByRole("columnheader",{name:"Title"})).toHaveAttribute("data-field-id",created.fieldId);
  await expect(grid(op).locator("[data-record-id]")).toHaveAttribute("data-record-id",row.recordId);
  await expect(grid(op).getByRole("cell",{name:rowValue,exact:true})).toBeVisible(options);
  await expect(op.getByText("1 matching records",{exact:true})).toBeVisible();
  const recovered=performance.now();
  await op.screenshot({path:join(evidence,"restore-native-grid.png")});
  const after=await snapshot(board,op);assert.deepEqual(after,before);
  stage="restore negative controls";
  assert.throws(()=>execFileSync(process.execPath,[helper,"restore",bundle,restored],{stdio:"pipe"}),error=>String(error.stderr).includes("EEXIST"));
  const altered=join(root,"altered-backup");
  await cp(bundle,altered,{recursive:true,errorOnExist:true,force:false});
  await writeFile(join(altered,"store","jazz","store-id"),"synthetic tamper control");
  const invalidDestination=join(root,"must-not-restore-corrupt");
  assert.throws(()=>execFileSync(process.execPath,[helper,"restore",altered,invalidDestination],{stdio:"pipe"}),error=>String(error.stderr).includes("Backup integrity verification failed"));
  await assert.rejects(()=>access(invalidDestination),error=>error.code==="ENOENT");
  const times={gracefulStopMs:Math.round(stoppedAt-start),backupMs:backup.elapsedMs,verifiedRestoreMs:restore.elapsedMs,
    restoreCopyWallMs:Math.round(copyComplete-restoreStart),restoreToHealthyMs:Math.round(healthy-restoreStart),
    restoreToOwnerGridMs:Math.round(recovered-restoreStart),stopToOwnerGridMs:Math.round(recovered-start)};
  const result={boardId:board,datasetId:created.datasetId,fieldId:created.fieldId,viewId:created.defaultViewId,recordId:row.recordId,
    catalogReceiptId:created.receiptId,catalogEventId:created.eventId,rowReceiptId:row.receiptId,rowEventId:row.eventId,
    rowValue,counts:counts(after),sameOwner:true,sameStoreContents:true,verifiedBytes:restore.bytes,verifiedFiles:restore.files,
    liveCanvasStreamClosed:true,liveCopyRejected:true,alteredCopyRejected:true,existingDestinationRejected:true,originalKeptStopped:true,qaFlags:false,publicEndpoint:false,times};
  await save("stopped-store-restore-trace",result);
  console.log("STOPPED_STORE_RESTORE_PASS",JSON.stringify(result));
}

let stage="startup";
try{
  await execute("pnpm",["auth:migrate:private"],patchboard);
  await startBackend(presentation||restoreRehearsal||narrowChrome||passiveNote||rowEditing?"1":"0",presentation||restoreRehearsal||narrowChrome||passiveNote?"1":"0",presentation||restoreRehearsal||narrowChrome||passiveNote?"1":"0");await startFrontend();browser=await chromium.launch(helium?{headless:false,executablePath:"/Applications/Helium.app/Contents/MacOS/Helium",args:["--no-first-run","--no-default-browser-check","--disable-background-networking"]}:{headless:true});
  const owner=await account("Owner",offlineNote),other=(assistant||typedAssistant||narrowChrome)?null:await account(passiveNote||rowEditing||offlineNote?"Editor":"Second account"),op=owner.page,np=other?.page;
  if(other)assert.notEqual(owner.identity.id,other.identity.id);
  stage="create native board: submit and verify POST 201";
  const createdBoard=op.waitForResponse(r=>r.url().endsWith("/api/boards")&&r.request().method()==="POST");
  await op.getByLabel("Create a board",{exact:true}).fill("Persistent catalog rehearsal");
  await op.getByRole("button",{name:"Create board",exact:true}).click();
  const response=await createdBoard;assert.equal(response.status(),201);
  const board=(await response.json()).board_id;
  stage="navigate to new board and wait for Share";
  await op.goto(origin+"/boards/"+board);
  await expect(op.getByRole("button",{name:"Share this board"})).toBeVisible(options);
  if(!typedAssistant&&!presentation&&!restoreRehearsal&&!narrowChrome&&!passiveNote&&!rowEditing){
  stage="verify disabled typed profile";
  const create={board_id:board,request_id:randomUUID(),name:"Persistent table",primary_field_name:"Title",default_view_name:"All rows"};
  assert.equal((await api(op,"records/tables/create",create)).status,404);
  assert.equal((await api(op,"records/views?board_id="+board)).status,404);
  await expect(op.getByRole("button",{name:"Open board Data"})).toHaveCount(0);
  }
  if(!typedAssistant&&!assistant&&!narrowChrome&&!passiveNote&&!offlineNote){
    stage="offline snapshot of newly created board";
    if(uiRegressions)await np.goto("about:blank");
    const initialSnapshot=await snapshot(board,op);
    stage="assert empty typed storage";
    assert.deepEqual(counts(initialSnapshot),zero);
  }

  if(uiRegressions){
    stage="restore authenticated pages after offline snapshot";
    await navigateStyled(op,origin+"/boards/"+board);
    await expect(op.getByRole("button",{name:"Share this board"})).toBeVisible(options);
    await navigateStyled(np,origin+"/boards");
    await expect(np.getByRole("button",{name:"Create board",exact:true})).toBeVisible(options);
    stage="workspace UI regressions: authorize and start scenarios";
    const results=await uiRegressionProof({board,owner,viewer:other,origin,authorize,connect,success,api,diagnostics,capture:async(name,page)=>page.screenshot({path:join(evidence,name+".png"),animations:"disabled"})});
    await writeFile(join(evidence,"diagnostics","ui-regression-result.json"),JSON.stringify(results,null,2));
    assert.equal(results.length,12);assert.ok(results.every(r=>r.status==="PASS"),"See ui-regression-result.json");
    stage="atomic diagram MCP parity and deleted-folder recovery";
    const diagramOwner=await account("Diagram Owner"),diagramEditor=await account("Diagram Editor");
    const diagrams=await answerDiagramFollowupProof({owner:diagramOwner,editor:diagramEditor,origin,authorize,connect,success,api,diagnostics});
    await writeFile(join(evidence,"diagnostics","answer-diagram-followup-result.json"),JSON.stringify(diagrams,null,2));
    stage="pagination: create a fresh account and board";
    const paginationOwner=await account("Pagination Owner");
    const fresh=await api(paginationOwner.page,"boards",{title:"Fresh 501-ID fixture"});
    assert.equal(fresh.status,201);
    const paginationBoard=fresh.body.board_id,ids=Array.from({length:501},()=>randomUUID());
    await Promise.all([op,np,diagramOwner.page,diagramEditor.page,paginationOwner.page].map(page=>page.goto("about:blank")));
    stage="pagination: seed known IDs in closed disposable store";
    const template=JSON.parse(await readFile(join(patchboard,"packages/jazz-schema/canvas-note-templates.json"),"utf8")).rectangle;
    await offline(async db=>{
      const tx=await db.serializableTransaction(tx=>{
        ids.forEach((id,index)=>{
          const payload=structuredClone(template);
          Object.assign(payload,{id,graphUid:paginationBoard,label:{markdown:"Fixture "+index},content:{markdown:"Synthetic note"}});
          payload.properties.nodePosition.position={x:(index%25)*400,y:Math.floor(index/25)*260};
          tx.insert(app.canvasEntities,{boardId:paginationBoard,kind:"node",payload,version:1,updatedBy:paginationOwner.identity.accountId},{id});
        });
      });
      await tx.wait({timeoutMs:10000});
    });
    stage="pagination: compare real native agent and external MCP";
    await navigateStyled(paginationOwner.page,origin+"/boards");
    await expect(paginationOwner.page.getByRole("button",{name:"Create board",exact:true})).toBeVisible(options);
    const pagination=await canvasPaginationProof({owner:paginationOwner,board:paginationBoard,origin,expectedIds:ids,authorize,connect,success});
    await writeFile(join(evidence,"diagnostics","canvas-pagination-result.json"),JSON.stringify(pagination,null,2));
  }else if(typedAssistant){
    stage="typed assistant QA profile";
    await nativeTypedDataProof({board,owner,origin,authorize,connect,success,api});
  }else if(assistant){
    stage="legacy compatibility and stopped-store migration";
    const nativeLegacy=await api(op,"note",{board_id:board,text:"Legacy native note",request_id:randomUUID()});
    assert.equal(nativeLegacy.status,201);
    const legacyGrant=await authorize(owner,board,"board:read board:write","Legacy compatibility rehearsal");
    const legacyClient=await connect(legacyGrant);
    const request={board_id:board,text:"Legacy MCP note",request_id:randomUUID()};
    const legacyMcp=success(await legacyClient.callTool({name:"create_note",arguments:request}));
    const originalLegacy=success(await legacyClient.callTool({name:"read_board",arguments:{board_id:board}}));
    assert.equal(originalLegacy.notes.length,2);
    await legacyClient.close();
    await op.goto("about:blank");
    await stopClosedStore();
    const migrate=(mode,hash)=> {
      const result=execFileSync(process.execPath,["--import","tsx","src/legacy-note-migration-cli.ts",
        mode,join(storeRoot,"jazz"),board,owner.identity.accountId,...(hash?[hash]:[])],
        {cwd:join(patchboard,"apps/server"),env:{...process.env,SASHAI_LEGACY_MIGRATION_OFFLINE:"1"},encoding:"utf8"});
      const report=result.split("\n").find(line=>line.startsWith("LEGACY_MIGRATION_REPORT "));
      assert.ok(report,"Migration CLI report missing");
      return JSON.parse(report.slice("LEGACY_MIGRATION_REPORT ".length));
    };
    const plan=migrate("plan");
    assert.equal(plan.counts.create,2);assert.equal(plan.created,0);
    const imported=migrate("apply",plan.planHash);
    assert.equal(imported.created,2);assert.equal(imported.collisions,0);
    const replay=migrate("apply",migrate("plan").planHash);
    assert.equal(replay.created,0);assert.equal(replay.counts.already_imported,2);
    await startBackend();
    const restarted=await connect(legacyGrant);
    assert.deepEqual(success(await restarted.callTool({name:"create_note",arguments:request})),legacyMcp);
    assert.deepEqual(success(await restarted.callTool({name:"read_board",arguments:{board_id:board}})),originalLegacy);
    await restarted.close();
    stage="native assistant parity and migrated note readback";
    await nativeAssistantProof({board,owner,viewer:await account("Assistant Viewer"),origin,authorize,connect,success,api,
      importedLegacyId:legacyMcp.note_id});
    console.log("NATIVE_LEGACY_MIGRATION_PASS",JSON.stringify({legacyNativeAndMcpCreate:true,offlineCli:true,imported:2,secondRunDuplicates:0,originalReceiptReplay:true,exactNativeMcpReadback:true}));
  }else if(offlineNote){
    await runOfflineNoteProof({owner,editor:other,board,origin,api,authorize,connect,success,save,evidence,restartOwner:()=>restartOwnerProfile(owner)});
  }else if(rowEditing){
    await runNativeRowEditing(board,owner,other,await account("Viewer"));
  }else if(passiveNote){
    stage="three-client passive note";
    await runPassiveNoteProof({owner,editor:other,viewer:await account("Viewer"),board,origin,api,save,evidence,diagnostics,browser:helium?"installed Helium "+browser.version():browser.version()});
  }else if(narrowChrome){
    if(process.argv.includes("--runnable-format"))await runnableFormatProof({browser,owner,board,origin,api,authorize,connect,success,save,evidence});
    else if(process.argv.includes("--sprint-workspace"))await sprintWorkspaceProof({browser,owner,board,origin,api,save,evidence});
    else await runNarrowChrome(board,owner);
  }else if(restoreRehearsal){
    await runRestoreRehearsal(board,owner,other);
  }else if(presentation){
    await runPresentation(board,owner,other);
  }else if(persistentMcp){
    await runPersistentMcp(board,owner,other);
  }else if(filteredSharing){
    await runFilteredSharing(board,owner,other);
  }else{
  stage="persistent profile create";
  await stop(backend);await startBackend("1");
  await op.goto(origin+"/boards/"+board);
  await op.getByRole("button",{name:"Open board Data"}).click();
  const data=op.getByRole("region",{name:"Board Data"});
  await expect(data.getByText("No saved views on this board.",{exact:true})).toBeVisible(options);
  const tableResponse=op.waitForResponse(r=>r.url().endsWith("/records/tables/create")&&r.request().method()==="POST");
  await data.getByLabel("Table name",{exact:true}).fill("Persistent table");
  await data.getByRole("button",{name:"Create table",exact:true}).click();
  const table=await tableResponse;assert.equal(table.status(),201);
  const created=await table.json();assert.equal(created.replayed,false);
  const input=table.request().postDataJSON();
  await expect(grid(op)).toHaveAttribute("data-dataset-id",created.datasetId,options);
  await expect(grid(op)).toHaveAttribute("data-view-id",created.defaultViewId);
  await expect(grid(op).getByRole("columnheader",{name:"Title"})).toHaveAttribute("data-field-id",created.fieldId);
  await expect(op.getByRole("button",{name:"Save view",exact:true})).toHaveCount(0);
  stage="committed row response lost; reload and exact retry";
  // Intercept the actual browser POST, let it reach the authority, capture
  // its committed 201 and discard the reply before it reaches the UI.
  let resolveFirstRow, rejectFirstRow;
  const firstRow=new Promise((yes,no)=>{resolveFirstRow=yes;rejectFirstRow=no;});
  const dropRowReply=async route=>{
    try{
      const input=route.request().postDataJSON();
      const committed=await route.fetch();
      assert.equal(committed.status(),201);
      const result=await committed.json();
      assert.equal(result.replayed,false);
      await route.abort("failed");
      resolveFirstRow({input,result});
    }catch(error){rejectFirstRow(error);await route.abort("failed").catch(()=>{});}
  };
  await op.route("**/patchboard-private/api/records/rows/create",dropRowReply,{times:1});
  await data.getByLabel("New row Title",{exact:true}).fill("Still here after restart");
  await data.getByRole("button",{name:"Add row",exact:true}).click();
  const first=await firstRow;
  const row=first.result,rowInput=first.input;
  assert.equal(row.updatedBy,owner.identity.accountId);
  await expect(data.getByText(/Commit outcome unconfirmed/)).toBeVisible(options);
  await expect(data.getByRole("button",{name:"Retry Add row",exact:true})).toBeEnabled(options);
  await op.reload();
  await op.getByRole("button",{name:"Open board Data"}).click();
  await expect(data.getByText(/Commit outcome unconfirmed/)).toBeVisible(options);
  await expect(data.getByLabel("New row Title",{exact:true})).toHaveValue(rowInput.value);
  await expect(data.getByLabel("New row Title",{exact:true})).toBeDisabled();
  await expect(data.getByRole("button",{name:"Add row",exact:true})).toBeDisabled();
  // Committed row is already visible from authoritative readback, even
  // though the browser never received the successful write response.
  await expect(grid(op).locator("[data-record-id]")).toHaveAttribute("data-record-id",row.recordId,options);
  await expect(op.getByText("1 matching records",{exact:true})).toBeVisible(options);
  await op.screenshot({path:join(evidence,"reload-before-retry.png")});
  const rowResponse=op.waitForResponse(r=>r.url().endsWith("/records/rows/create")&&r.request().method()==="POST");
  await data.getByRole("button",{name:"Retry Add row",exact:true}).click();
  const rowReply=await rowResponse;assert.equal(rowReply.status(),201);
  assert.deepEqual(rowReply.request().postDataJSON(),rowInput);
  const replay=await rowReply.json();assert.deepEqual(replay,{...row,replayed:true});
  await expect(data.getByText("Row added.",{exact:true})).toBeVisible(options);
  await expect(data.getByRole("button",{name:"Retry Add row",exact:true})).toHaveCount(0);
  await expect.poll(()=>op.evaluate(()=>Object.keys(sessionStorage).filter(k=>k.startsWith("dim0:catalog-intent:v1:")).length)).toBe(0);
  console.log("PERSISTENT_ROW_RELOAD_RETRY_PASS",JSON.stringify({requestId:rowInput.request_id,recordId:row.recordId,receiptId:row.receiptId,eventId:row.eventId,replayed:replay.replayed,identicalInput:true}));
  await expect(grid(op).getByRole("cell",{name:"Still here after restart",exact:true})).toBeVisible(options);
  await expect(grid(op).locator("[data-record-id]")).toHaveAttribute("data-record-id",row.recordId);
  await expect(op.getByText("1 matching records",{exact:true})).toBeVisible();
  await op.screenshot({path:join(evidence,"before-restart.png")});
  const ref={board_id:board,dataset_id:created.datasetId,view_id:created.defaultViewId};

  stage="nonmember and scope boundaries";
  const denied={
    table:(await api(np,"records/tables/create",{...input,request_id:randomUUID()})).status,
    row:(await api(np,"records/rows/create",{...rowInput,request_id:randomUUID()})).status,
    list:(await api(np,"records/views?board_id="+board)).status,
    query:(await api(np,"records/views/owner-query",{...ref,page_size:1})).status
  };
  assert.deepEqual(denied,{table:403,row:403,list:403,query:403});
  const unsupported={
    share:(await api(op,"records/views/share",ref)).status,
    createView:(await api(op,"records/views/create",{})).status,
    patch:(await api(op,"records/patch",{})).status,
    unrestricted:(await api(op,"records/dataset?board_id="+board+"&dataset_id="+created.datasetId)).status
  };
  assert.deepEqual(unsupported,{share:404,createView:404,patch:404,unrestricted:404});
  const meta=await (await fetch(origin+"/.well-known/oauth-authorization-server/patchboard-auth")).json();
  assert.ok(Array.isArray(meta.scopes_supported)&&!meta.scopes_supported.includes("table:create"));
  await op.keyboard.press("Escape");
  await op.getByRole("button",{name:"Share this board"}).click();
  await expect(op.getByRole("region",{name:"Saved view links"})).toHaveCount(0);
  await op.keyboard.press("Escape");

  stage="close authority and reopen persistent store";
  const before=await snapshot(board,op);assert.deepEqual(counts(before),one);
  assert.equal(before.typedRecords[0].updatedBy,owner.identity.accountId);
  assert.equal(before.typedRecords[0].id,row.recordId);
  assert.equal(before.typedRecords[0].cells[created.fieldId],"Still here after restart");
  assert.equal(before.typedCatalogReceipts[0].id,created.receiptId);
  assert.equal(before.typedCatalogEvents[0].id,created.eventId);
  assert.equal(before.typedPatchReceipts[0].id,row.receiptId);
  assert.equal(before.typedPatchEvents[0].id,row.eventId);
  // Reopen through the same HTTPS origin and existing passkey account, not a reseeded store.
  await op.goto(origin+"/boards");
  await op.getByRole("button",{name:"Sign out",exact:true}).click();
  await expect(op).toHaveURL(origin+"/signin",options);
  await op.getByRole("button",{name:"Sign in with passkey",exact:true}).click();
  await expect(op).toHaveURL(origin+"/boards",options);
  const identity=(await api(op,"me")).body;
  assert.equal(identity.id,owner.identity.id);assert.equal(identity.accountId,owner.identity.accountId);
  await op.getByRole("button",{name:/Persistent catalog rehearsal/}).click();
  await op.getByRole("button",{name:"Open board Data"}).click();
  await op.getByRole("button",{name:"Open saved view All rows",exact:true}).click();
  await expect(grid(op).getByRole("cell",{name:"Still here after restart",exact:true})).toBeVisible(options);
  await expect(grid(op)).toHaveAttribute("data-dataset-id",created.datasetId);
  await expect(grid(op)).toHaveAttribute("data-view-id",created.defaultViewId);
  await expect(grid(op).getByRole("columnheader",{name:"Title"})).toHaveAttribute("data-field-id",created.fieldId);
  await expect(grid(op).locator("[data-record-id]")).toHaveAttribute("data-record-id",row.recordId);
  await op.screenshot({path:join(evidence,"after-restart.png")});
  const after=await snapshot(board,op);assert.deepEqual(after,before);

  stage="turn persistent profile off without changing data";
  await stop(backend);await startBackend("0");await op.goto(origin+"/boards/"+board);
  await expect(op.getByRole("button",{name:"Share this board"})).toBeVisible(options);
  const off={list:(await api(op,"records/views?board_id="+board)).status,
    table:(await api(op,"records/tables/create",input)).status,
    row:(await api(op,"records/rows/create",rowInput)).status,
    query:(await api(op,"records/views/owner-query",{...ref,page_size:1})).status};
  assert.deepEqual(off,{list:404,table:404,row:404,query:404});
  await expect(op.getByRole("button",{name:"Open board Data"})).toHaveCount(0);
  assert.deepEqual(await snapshot(board,op),before);
  await save("persistent-text-catalog-trace",{profile:"persistent HTTPS (loopback TLS proxy)",qaFlags:false,
    nonTemporaryFixture:true,initial:zero,created,row,replay,rowRequestId:rowInput.request_id,identicalRowRetry:true,lostCommittedResponse:true,reloadedBeforeConfirmation:true,denied,unsupported,tableCreateScopeAdvertised:false,
    postRestart:counts(after),sameAccount:true,stableIds:true,writerPreserved:true,afterFeatureOff:counts(before),off});
  console.log("PERSISTENT_TEXT_CATALOG_PASS",JSON.stringify({datasetId:created.datasetId,fieldId:created.fieldId,viewId:created.defaultViewId,recordId:row.recordId,counts:counts(after),identicalRowRetry:true,replayed:replay.replayed,denied,unsupported,off}));
  }
}catch(error){
  await diagnostics.failure(stage,error).catch(()=>console.error("BROWSER_DIAGNOSTIC_CAPTURE_FAILED",stage));
  console.error("PERSISTENT_TEXT_CATALOG_FAILURE",stage,JSON.stringify(safeException(error)));
  process.exitCode=1;
}finally{
  for(const client of clientList)await client.close().catch(()=>{});
  for(const context of persistentContexts)await context.close().catch(()=>{});
  await browser?.close().catch(()=>{});
  for(const job of jobs)await stop(job);
  await new Promise(resolve=>tls.close(resolve));
  await rm(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});
}
