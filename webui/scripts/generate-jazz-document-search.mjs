// Bundle only the existing DOM-free native document chunker and index. External dependencies
// remain normal pinned server dependencies, never duplicated implementations.
import { build } from "esbuild"
import { readFileSync, writeFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { dirname, resolve } from "node:path"

const root=resolve(dirname(fileURLToPath(import.meta.url)),"..")
const output=resolve(root,"../integrations/patchboard/apps/server/src/generated/document-search.mjs")
const result=await build({
  absWorkingDir:root,
  stdin:{contents:'export { chunkMarkdown } from "./src/features/agent/engine/doc-chunk.ts"; export { DocChunkIndex } from "./src/features/board/search/doc-index.ts"',resolveDir:root,sourcefile:"jazz-document-search-entry.ts",loader:"ts"},
  tsconfig:"tsconfig.app.json",
  bundle:true,write:false,format:"esm",platform:"node",target:"es2022",packages:"external",
  banner:{js:"// Generated from native document chunker and index; do not edit. Run node scripts/generate-jazz-document-search.mjs from webui."},
  legalComments:"inline",
})
const source=result.outputFiles[0].text
if(process.argv.includes("--check")){
  if(readFileSync(output,"utf8")!==source)throw new Error("Native document search changed; regenerate Jazz server bundle")
}else writeFileSync(output,source)
