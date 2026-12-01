// Bundle only the existing DOM-free native validator. External dependencies
// remain normal pinned server dependencies, never duplicated implementations.
import { build } from "esbuild"
import { readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"

const root=resolve(dirname(fileURLToPath(import.meta.url)),"..")
const output=resolve(root,"../integrations/patchboard/apps/server/src/generated/applet-validator.mjs")
const result=await build({
  absWorkingDir:root,
  stdin:{contents:'export { validateApplet } from "./src/features/applet/compile/index.ts"',resolveDir:root,sourcefile:"jazz-applet-validator-entry.ts",loader:"ts"},
  tsconfig:"tsconfig.app.json",
  bundle:true,write:false,format:"esm",platform:"node",target:"es2022",packages:"external",
  banner:{js:"// Generated from webui/src/features/applet/compile; do not edit. Run node scripts/generate-jazz-applet-validator.mjs from webui."},
  legalComments:"inline",
})
const source=result.outputFiles[0].text
if(process.argv.includes("--check")){
  if(readFileSync(output,"utf8")!==source)throw new Error("Native applet validator changed; regenerate Jazz server bundle")
}else writeFileSync(output,source)
