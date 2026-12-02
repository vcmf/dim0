import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp,readFile,readdir,rm,stat} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {chromium} from "@playwright/test";
import {createBrowserDiagnostics,safeRequestPath,safeCallLog,safeException} from "./browser-diagnostics.mjs";

test("diagnostics strip URL credentials, opaque path components, queries and DOM values",()=>{
  assert.equal(safeRequestPath("https://user:password@fixture.invalid/patchboard-private/api/members/role?secret=hidden#private"),"/patchboard-private/api/members/role");
  assert.equal(safeRequestPath("https://fixture.invalid/invite/opaque-short-token?token=hidden"),"/invite/[redacted]");
  assert.equal(safeRequestPath("https://fixture.invalid/assets/katex-CyAuISp2.css"),"/assets/katex-CyAuISp2.css");
  const log=safeCallLog({message:"locator.click: Timeout 30000ms exceeded.\nCall log:\n  - waiting for getByRole('button', { name: 'sensitive text' })\n  - locator resolved to <button data-token=\"password-secret\">hidden-inner-text</button>\n  - navigating to https://user:password@fixture.invalid/signup?token=hidden\n  - waiting for element to be visible, enabled and stable\n  - element is not enabled"});
  assert.match(log,/Timeout 30000ms/);
  assert.match(log,/element is not enabled/);
  assert.match(log,/getByRole/);
  for(const secret of ["sensitive text","password-secret","hidden-inner-text","user:password","token=hidden","fixture.invalid"])assert.ok(!log.includes(secret));
});

test("setup diagnostic preserves sanitized exception and relevant source locations",()=>{
  const error=new TypeError("Store lock failed: 17; token=hidden-token");
  error.stack="TypeError: hidden-token\n    at offline (file:///private/fixture/native-persistent-text-catalog-proof.mjs:198:12)";
  const result=safeException(error);
  assert.equal(result.type,"TypeError");
  assert.deepEqual(result.stack,["native-persistent-text-catalog-proof.mjs:198:12"]);
  assert.ok(!JSON.stringify(result).includes("hidden-token"));
  assert.match(safeException(Error("Store lock failed: 17")).message,/Store lock failed: 17/);
});

test("real failed click writes sanitized evidence without masking the original failure",async()=>{
  const directory=await mkdtemp(join(tmpdir(),"browser-diagnostics-test-"));
  const browser=await chromium.launch({headless:true});
  try{
    const page=await browser.newPage();
    const diagnostics=await createBrowserDiagnostics(directory);
    const origin="https://fixture.invalid";
    diagnostics.watch(page,"Synthetic Editor",origin);
    await page.route("**/*",route=>route.fulfill({status:200,contentType:"text/html",body:'<button disabled>Disabled control</button><input value="fixture-secret-value">'}));
    await page.goto(origin+"/signup?token=fixture-secret-value");
    const control=page.getByRole("button",{name:"Disabled control"});
    await assert.rejects(()=>diagnostics.step(page,"Synthetic Editor signup: click Disabled control",control,()=>control.click({timeout:150})),/Timeout 150ms exceeded/);
    const file=(await readdir(directory)).find(x=>x.endsWith("-failure.json"));
    assert.ok(file);
    const raw=await readFile(join(directory,file),"utf8");
    const report=JSON.parse(raw);
    assert.equal(report.step,"Synthetic Editor signup: click Disabled control");
    assert.equal(report.control.visible,true);
    assert.equal(report.control.enabled,false);
    assert.equal(report.control.matches,1);
    assert.match(report.callLog,/element is not enabled/);
    assert.equal(report.page,"/signup");
    assert.ok(report.requests.some(r=>r.path==="/signup"&&r.status===200&&Number.isFinite(r.responseMs)));
    assert.ok(report.requests.every(r=>Number.isFinite(r.elapsedMs)));
    assert.ok(!raw.includes("fixture-secret-value"));
    assert.ok(!raw.includes("token="));
    assert.ok((await stat(join(directory,report.screenshot))).size>0);
    const steps=JSON.parse(await readFile(join(directory,"steps.json"),"utf8"));
    assert.equal(steps[0].status,"failed");
  }finally{await browser.close();await rm(directory,{recursive:true,force:true});}
});
