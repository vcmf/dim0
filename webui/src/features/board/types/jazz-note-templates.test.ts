import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"
import { describe, expect, it } from "vitest"
import { createDefaultNote } from "./note"
import { createDefaultLink } from "./link"
import { MAX_BOARD_DEPTH, NODE_LIMITS } from "../lib/board-limit"
import { markdownNoteTypes } from "@/features/agent/jazz/board-tools"

// The deployable server package carries factory-generated defaults, not a second hand-written model.
// Regenerate explicitly from the repository root's webui: UPDATE_JAZZ_NOTE_TEMPLATES=1 npx vitest run src/features/board/types/jazz-note-templates.test.ts
const target = resolve(process.cwd(), "../integrations/patchboard/packages/jazz-schema/canvas-note-templates.json")

describe("Jazz typed note creation defaults", () => {
  it("keeps the server applet validator generated from the native compiler", () => {
    execFileSync(process.execPath, ["scripts/generate-jazz-applet-validator.mjs","--check"], { cwd:process.cwd() })
  })
  it("keeps shared document search generated from the native chunker and index",()=>{
    execFileSync(process.execPath,["scripts/generate-jazz-document-search.mjs","--check"],{cwd:process.cwd()})
  })
  it("keeps artifact and anchor schemas identical and the native ink engine pinned",()=>{
    const browser=readFileSync(resolve(process.cwd(),"src/features/agent/jazz/artifact-tool-schemas.ts"),"utf8")
    const server=readFileSync(resolve(process.cwd(),"../integrations/patchboard/apps/server/src/canvas-artifact-schemas.ts"),"utf8")
    expect(browser).toBe(server)
    const nativeLock=JSON.parse(readFileSync(resolve(process.cwd(),"package-lock.json"),"utf8"))
    const serverPackage=JSON.parse(readFileSync(resolve(process.cwd(),"../integrations/patchboard/apps/server/package.json"),"utf8"))
    expect(serverPackage.dependencies["@canvas-harness/core"]).toBe(nativeLock.packages["node_modules/@canvas-harness/core"].version)
  })
  it("keeps the server templates identical to the canonical native note factory", () => {
    const templates = Object.fromEntries([...markdownNoteTypes, "folder" as const, "applet" as const, "image" as const, "ink" as const].map(nodeType => {
      const note = createDefaultNote({ boardId: "fixture", nodeType })
      const template = Object.fromEntries(Object.entries(note).filter(([key]) =>
        !["id", "graphUid", "createdAt", "roughSeed"].includes(key)))
      return [nodeType, template]
    }))
    const serialized = JSON.stringify(templates, null, 2) + "\n"
    if (process.env.UPDATE_JAZZ_NOTE_TEMPLATES === "1") writeFileSync(target, serialized)
    expect(JSON.parse(readFileSync(target, "utf8"))).toEqual(JSON.parse(serialized))
    const guidanceFile=resolve(process.cwd(),"../integrations/patchboard/packages/jazz-schema/canvas-authoring-guides.json")
    const guidance={diagram:readFileSync(resolve(process.cwd(),"src/features/agent/prompts/skills/diagram.md"),"utf8"),applet:readFileSync(resolve(process.cwd(),"src/features/agent/prompts/skills/applet.md"),"utf8")}
    if(process.env.UPDATE_JAZZ_NOTE_TEMPLATES==="1")writeFileSync(guidanceFile,JSON.stringify(guidance,null,2)+"\n")
    expect(JSON.parse(readFileSync(guidanceFile,"utf8"))).toEqual(guidance)
    const limits = JSON.stringify({ maxDepth: MAX_BOARD_DEPTH, maxFoldersPerLayer: NODE_LIMITS.folder }, null, 2) + "\n"
    const policy = resolve(process.cwd(), "../integrations/patchboard/packages/jazz-schema/canvas-folder-limits.json")
    if (process.env.UPDATE_JAZZ_NOTE_TEMPLATES === "1") writeFileSync(policy, limits)
    expect(JSON.parse(readFileSync(policy, "utf8"))).toEqual(JSON.parse(limits))
    const link = createDefaultLink("fixture", "source", "target")
    const linkTemplate = Object.fromEntries(Object.entries(link).filter(([key]) =>
      !["id", "graphUid", "source", "target", "createdAt", "parentId"].includes(key)))
    const linkJson = JSON.stringify(linkTemplate, null, 2) + "\n"
    const linkFile = resolve(process.cwd(), "../integrations/patchboard/packages/jazz-schema/canvas-link-template.json")
    if (process.env.UPDATE_JAZZ_NOTE_TEMPLATES === "1") writeFileSync(linkFile, linkJson)
    expect(JSON.parse(readFileSync(linkFile, "utf8"))).toEqual(JSON.parse(linkJson))
  })
})
