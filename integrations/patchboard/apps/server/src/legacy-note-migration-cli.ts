/** Explicit offline operator command. Always rehearse on a verified copy;
 * no HTTP/MCP endpoint or application startup invokes this script.
 */
import assert from "node:assert/strict";
import {lstatSync,realpathSync} from "node:fs";
import {isAbsolute,join,resolve} from "node:path";
import {spawnSync} from "node:child_process";
import {createJazz,sqlite} from "jazz-tools/backend";
import {app} from "@patchboard/jazz-schema";
import permissions from "@patchboard/jazz-schema/private.permissions.json" with {type:"json"};
import {migrateLegacyCanvasNotes} from "./legacy-note-migration.ts";

const [mode,store,boardId,actorId,expectedPlanHash]=process.argv.slice(2);
assert(mode==="plan"||mode==="apply"||mode==="rollback-plan"||mode==="rollback",
  "Usage: legacy-note-migration-cli.ts plan|apply|rollback-plan|rollback ABS_STOPPED_JAZZ_STORE BOARD_UUID OWNER_UUID [PLAN_HASH]");
assert(store&&isAbsolute(store)&&resolve(store)===store&&realpathSync(store)===store&&lstatSync(store).isDirectory(),
  "Use the existing absolute canonical directory of a stopped Jazz store copy");
assert(lstatSync(join(store,"jazz.sqlite")).isFile(),"Existing Jazz database required");
const uuid=/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
assert(boardId&&uuid.test(boardId)&&actorId&&uuid.test(actorId),"Board and current Jazz Owner UUIDs required");
const execute=mode==="apply"||mode==="rollback";
assert(execute?expectedPlanHash&&/^[a-f0-9]{64}$/.test(expectedPlanHash):!expectedPlanHash,
  "Writes require the exact reviewed dry-run hash; plans take no hash");
assert(process.env.SASHAI_LEGACY_MIGRATION_OFFLINE==="1",
  "Explicit operator offline acknowledgement required; fence all writers and work on a backup copy");
const stopped=spawnSync("lsof",["-t","+D",store],{encoding:"utf8",timeout:30000});
assert(!stopped.error&&stopped.status===1&&!stopped.stdout.trim()&&!stopped.stderr.trim(),
  "Store may be open, or lsof could not verify it");
process.env.JAZZ_APP_DIR=new URL("../../../packages/jazz-schema",import.meta.url).pathname;
const jazz=await createJazz({app,permissions,store:sqlite({path:store}),authenticate:()=>null}).ready();
try{console.log("LEGACY_MIGRATION_REPORT "+JSON.stringify(await migrateLegacyCanvasNotes(jazz.db,{mode,boardId,actorId,...(expectedPlanHash?{expectedPlanHash}:{})})));}
finally{await jazz.close();}
