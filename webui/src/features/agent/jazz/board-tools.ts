import { readJazzAppletState, writeJazzAppletState } from "@/features/applet/render/jazz-applet-state-client"
import { z } from "zod"
import {writeArtifactInput,connectorAnchorsInput,imageReferenceInput,inkStrokeInput} from "./artifact-tool-schemas"
import { defineTool } from "../engine/types"
import { createJazzAnswerDiagram, createJazzArtifact, formatJazzCanvasEntity, writeJazzDocument, searchJazzDocuments, learnJazzApplet, learnJazzDiagram, arrangeJazzNotes, writeJazzNote, navigateJazzFolder, createJazzFolder, moveJazzCanvasEntities, groupJazzCanvasEntities, createJazzLink, deleteJazzCanvasEntity, JazzCanvasApiError, getJazzCanvasEntity, listJazzCanvasEntityPage, searchJazzCanvasNotes, patchJazzCanvasMarkdown } from "@/features/board/jazz/jazz-canvas-api"


// Ordinary Markdown nodes; executable sources, media and hierarchy have dedicated contracts.
export const markdownNoteTypes = ["rectangle", "text", "sheet", "ellipse", "diamond", "soft-diamond",
  "tag", "layered-circle", "layered-rectangle", "thought-cloud", "capsule", "layered-diamond", "slide"] as const

const entityId = z.string().regex(/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i)


const color=z.string().regex(/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/i);
const point=z.object({x:z.number().finite(),y:z.number().finite()}).strict();
const size=z.object({width:z.number().finite().positive(),height:z.number().finite().positive()}).strict();
const arrow=z.enum(["none","arrow","barb","arrow-filled"]);
const formatStyle=z.object({
  angle:z.number().finite().optional(),strokeColor:color.optional(),backgroundColor:color.optional(),
  textColor:color.optional(),strokeWidth:z.number().finite().positive().max(64).optional(),
  strokeStyle:z.enum(["solid","dashed","dotted"]).optional(),
  fillStyle:z.enum(["solid","hachure","cross-hatch","zigzag","dots"]).optional(),
  opacity:z.number().min(0).max(100).optional(),roughness:z.number().min(0).max(1).optional(),
  roundness:z.number().min(0).max(2).optional(),
  fontFamily:z.enum(["handwriting","sans-serif","serif","monospace","informal"]).optional(),
  fontSize:z.enum(["S","M","L","XL"]).optional(),
  textAlign:z.enum(["left","center","right"]).optional(),
  textStyle:z.enum(["normal","bold","italic","underline","strikethrough"]).optional(),
  pathStyle:z.enum(["bezier","straight","polyline"]).optional(),
  sourceArrowhead:arrow.optional(),targetArrowhead:arrow.optional(),
}).strict().refine(value=>Object.keys(value).length>0,"Provide at least one style field");
export const canvasFormatPatch=z.object({
  position:point.optional(),size:size.optional(),style:formatStyle.optional(),
  z_index:z.number().int().safe().optional(),pinned:z.boolean().optional(),
  link_label:z.string().max(2000).optional(),slide_name:z.string().max(2000).optional(),
  image_reference:imageReferenceInput.optional(),ink_stroke:inkStrokeInput.optional(),connector_anchors:connectorAnchorsInput.optional(),
  endpoints:z.object({source_id:entityId,target_id:entityId}).strict().optional(),
}).strict().refine(value=>Object.keys(value).length>0,"Provide at least one formatting field");
export const formatCanvasInput=z.object({
  entity_id:entityId,expected_version:z.number().int().min(1).max(Number.MAX_SAFE_INTEGER-1),
  request_id:z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),patch:canvasFormatPatch,
}).strict();


/** Bind the turn to one verified board/layer. Every write awaits a server commit. */
export function jazzBoardTools(boardId: string, rootId: string | null, writable: boolean, checkScope: () => void) {
  let workingFolder = rootId
  const reads = [
    defineTool({
      name:"doc_search",
      description:"Search shared uploaded document text. Ground document answers in the returned passages and cite exact document titles and chunk IDs; content and entity versions identify the citation.",
      parameters:z.object({query:z.string().trim().min(1).max(200)}).strict(),
      run:async({query})=>{
        checkScope()
        return searchJazzDocuments(boardId,query)
      },
    }),
    defineTool({
      name:"learn_generate_applet",
      description:"Load the native declarative applet grammar and examples before creating or editing applet JSX.",
      parameters:z.object({}).strict(),
      keepFullResult:true,
      run:async()=>{
        checkScope()
        return learnJazzApplet(boardId)
      },
    }),
    defineTool({
      name:"learn_generate_diagram",
      description:"Load guidance before composing a mindmap, taxonomy, schema or flowchart with linked notes and layout.",
      parameters:z.object({}).strict(),
      keepFullResult:true,
      run:async()=>{
        checkScope()
        return learnJazzDiagram(boardId)
      },
    }),
    defineTool({
      name: "navigate",
      description: "Inspect root, a folder UUID, or up. Sets your working folder for subsequent writes during this turn without moving the user's view.",
      parameters: z.object({ target: z.union([z.literal("root"), z.literal("up"), entityId]) }).strict(),
      run: async ({ target }) => {
        checkScope()
        const result = await navigateJazzFolder(boardId, target, workingFolder)
        checkScope()
        workingFolder = result.folder_id
        return result
      },
    }),
    defineTool({
      name: "search_notes",
      description: "Search note title, body or ID across folders. Continue with next_offset, even after an empty page, until null. Concurrent insertions/deletions can shift pages.",
      parameters: z.object({ query: z.string().trim().min(1).max(200), offset: z.number().int().nonnegative().optional() }).strict(),
      run: async ({ query, offset }) => {
        checkScope()
        return searchJazzCanvasNotes(boardId, query, offset)
      },
    }),
    defineTool({
      name: "get_applet_state",
      description: "Read a shared applet's runtime JSON and state version. The canvas entity has a separate version.",
      parameters: z.object({ note_id: entityId }).strict(),
      run: async ({ note_id }) => {
        checkScope()
        return readJazzAppletState(boardId, note_id)
      },
    }),
    defineTool({
      name: "list_canvas_entities",
      description: "List authorized board entities in stable ID order. Continue with next_offset until null; concurrent writes can shift pages. Default 100, maximum 500 per page. Large pages may be presented as complete entity_ids with projection ids_only; use get_canvas_entity for full records.",
      parameters: z.object({ offset: z.number().int().nonnegative().safe().optional(), limit: z.number().int().min(1).max(500).optional() }).strict(),
      run: async ({ offset, limit }) => {
        checkScope()
        return listJazzCanvasEntityPage(boardId, offset, limit)
      },
    }),
    defineTool({
      name: "get_canvas_entity",
      description: "Read a board entity by ID, including its content, writer and authoritative version.",
      parameters: z.object({ entity_id: entityId }).strict(),
      run: async ({ entity_id }) => {
        checkScope()
        return await getJazzCanvasEntity(boardId, entity_id) ?? { error: "Entity not found" }
      },
    }),
  ]
  if (!writable) return reads
  return [...reads,
    defineTool({
      name:"format_canvas_entity",
      description:"Versioned node position, size, z-index, pinning, slide name and visual style; or connector label, visual style and same-folder endpoints. Preserves content, groups and state. Read current version, use stable request_id, Use endpoints for node centers or connector_anchors for free points/local offsets/control point; image_reference replaces an image reference, ink_stroke replaces normalized ink geometry.",
      parameters:formatCanvasInput,
      run:async input=>{
        checkScope()
        return formatJazzCanvasEntity(boardId,input)
      },
    }),
    defineTool({
      name:"write_document",
      description:"Create a document from already extracted Markdown, or replace its text with current entity version. Supply stable request_id and caller UUID. For new documents use expected_version=0 and x/y; for replacements omit all placement fields and get explicit user approval. PDF parsing is a separate upload action.",
      parameters:z.object({
        id:entityId,expected_version:z.number().int().min(0).max(Number.MAX_SAFE_INTEGER-1),
        request_id:z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),title:z.string().trim().min(1).max(2000),
        markdown:z.string().min(1).max(200000),pages:z.number().int().min(1).max(30),
        x:z.number().finite().optional(),y:z.number().finite().optional(),parent_id:entityId.nullable().optional(),
      }).strict(),
      run:async(input,ctx)=>{
        checkScope()
        if(input.expected_version>0){
          if(!ctx.confirmTool || await ctx.confirmTool({name:"write_document",args:{id:input.id,title:input.title}})==="deny")
            return {error:"user_declined"}
          checkScope()
        }
        return writeJazzDocument(boardId,input.expected_version===0&&input.parent_id===undefined?{...input,parent_id:workingFolder}:input)
      },
    }),
    defineTool({
      name:"create_answer_diagram",
      description:"Atomically create 2-12 rectangle nodes and 1-30 links with below-content layout. Supply stable UUIDs, kind Mapify (rooted tree) or Schemify (connected graph), explicit parent_id (folder or null for root) and request_id. Retry the identical command on uncertain outcomes. Returns original entity IDs on replay; changed input conflicts. No second model invocation.",
      parameters:z.object({
        request_id:z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
        kind:z.enum(["Mapify","Schemify"]),parent_id:entityId.nullable(),
        nodes:z.array(z.object({id:z.string().uuid(),title:z.string().min(1).max(200),markdown:z.string().max(1000)}).strict()).min(2).max(12),
        links:z.array(z.object({id:z.string().uuid(),source_id:z.string().uuid(),target_id:z.string().uuid(),label:z.string().max(200)}).strict()).min(1).max(30),
      }).strict(),
      run:async input=>{
        checkScope()
        return createJazzAnswerDiagram(boardId,input)
      },
    }),
    defineTool({
      name: "arrange_notes",
      description: "Arrange 2-60 selected versioned nodes in one folder. Shared Dagre/mind-map layout. Preview bounds without writing; commit with a stable request_id and current versions. Direction auto, LR, RL, TB or BT. Optional placement below_content puts the cluster below other nodes in the folder.",
      parameters: z.object({ entities: z.array(z.object({ entity_id: entityId,
        expected_version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1) }).strict()).min(2).max(60),
        direction: z.enum(["auto","LR","RL","TB","BT"]).default("auto"),
        placement: z.literal("below_content").optional(),
        preview: z.boolean().default(false), request_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }).strict(),
      run: async input => {
        checkScope()
        return arrangeJazzNotes(boardId, input)
      },
    }),
    defineTool({
      name: "group_canvas_entities",
      description: "Atomically group or ungroup selected versioned nodes and links in one folder. Supply a stable group ID, mode group (at least two targets) or ungroup, and a request_id. Preserves other memberships and geometry.",
      parameters: z.object({ entities: z.array(z.object({ entity_id: entityId,
        expected_version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1) }).strict()).min(1).max(100),
        mode: z.enum(["group", "ungroup"]), group_id: z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/),
        request_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }).strict(),
      run: async input => {
        checkScope()
        return groupJazzCanvasEntities(boardId, input)
      },
    }),
    defineTool({
      name:"write_canvas_artifact",
      description:"Create an image reference or pressure-aware ink node with a fresh UUID and title. Supply approved HTTPS or small raster data URL; no upload or server fetch. Ink accepts world samples and stroke size. Omit parent_id for the working folder. Read UUID before retrying uncertain creation.",
      parameters:writeArtifactInput,
      run:async({parent_id,...input})=>{
        checkScope()
        return createJazzArtifact(boardId,{...input,parent_id:parent_id===undefined?workingFolder:parent_id})
      },
    }),
    defineTool({
      name: "link_notes",
      description: "Connect two same-folder node IDs or explicit anchors (free world points or node-local offsets), optional control_point and parent_id for free connectors. Use a fresh UUID. Optional label, path style and arrowheads. Read that ID before retrying an uncertain creation.",
      parameters: z.object({ id: entityId, source_id: entityId.optional(), target_id: entityId.optional(), anchors:connectorAnchorsInput.optional(),parent_id:entityId.nullable().optional(), label: z.string().max(2000).optional(),
        path_style: z.enum(["bezier", "straight", "polyline"]).optional(),
        source_arrowhead: z.enum(["none", "arrow", "barb", "arrow-filled"]).optional(),
        target_arrowhead: z.enum(["none", "arrow", "barb", "arrow-filled"]).optional(),
      }).strict(),
      run: async input => {
        checkScope()
        return createJazzLink(boardId,input.parent_id===undefined&&input.anchors&&"world_point" in input.anchors.source&&"world_point" in input.anchors.target?{...input,parent_id:workingFolder}:input)
      },
    }),
    defineTool({
      name: "delete_canvas_entity",
      description: "Delete a node or link using its current version and explicit user approval. Nonempty folders cannot be deleted; move or delete their children first. Delete incident links before deleting connected nodes. Read the entity before deleting.",
      parameters: z.object({ entity_id: entityId, expected_version: z.number().int().positive() }).strict(),
      run: async ({ entity_id, expected_version }, ctx) => {
        checkScope()
        if (!ctx.confirmTool || await ctx.confirmTool({ name: "delete_canvas_entity", args: { entity_id, expected_version } }) === "deny")
          return { error: "user_declined" }
        checkScope()
        try {
          return await deleteJazzCanvasEntity(boardId, entity_id, expected_version)
        } catch (error) {
          if (error instanceof JazzCanvasApiError && error.code) return { error: error.code }
          throw error
        }
      },
    }),
    defineTool({
      name: "move_canvas_entities",
      description: "Atomically move 1-100 versioned entities to a folder or root (null). Include connected endpoints and their links together. Select folder roots without descendants. Reuse request_id only for identical retries.",
      parameters: z.object({ entities: z.array(z.object({ entity_id: entityId,
        expected_version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER - 1) }).strict()).min(1).max(100),
        parent_id: entityId.nullable(), request_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/) }).strict(),
      run: async input => {
        checkScope()
        return moveJazzCanvasEntities(boardId, input)
      },
    }),
    defineTool({
      name: "create_folder",
      description: "Create a navigable folder with a fresh UUID, title and coordinates. Omit parent_id for the working folder, or set null for root.",
      parameters: z.object({ id: entityId, title: z.string().max(2000), x: z.number().finite(),
        y: z.number().finite(), parent_id: entityId.nullable().optional() }).strict(),
      run: async ({ parent_id, ...input }) => {
        checkScope()
        return createJazzFolder(boardId, { ...input, parent_id: parent_id === undefined ? workingFolder : parent_id })
      },
    }),
    defineTool({
      name: "update_applet_state",
      description: "Replace shared applet runtime state (16 KiB maximum). Read current state, preserve unrelated keys and supply its state version. On conflict read again.",
      parameters: z.object({
        note_id: entityId, expected_version: z.number().int().nonnegative(),
        value: z.record(z.string(), z.unknown()),
      }).strict(),
      run: async ({ note_id, expected_version, value }) => {
        checkScope()
        return writeJazzAppletState(boardId, note_id, expected_version, value)
      },
    }),
    defineTool({
      name: "write_note",
      description: "Create an ordinary Markdown note, presentation frame (note_type=slide), or compiler-validated applet (note_type=applet; markdown contains JSX) with a supported type, fresh UUID, title, body and world coordinates. Omit parent_id for the working folder; use null for root. After an uncertain result read that ID before retrying.",
      parameters: z.object({ id: entityId, title: z.string().max(2000), markdown: z.string().max(16000),
        x: z.number().finite(), y: z.number().finite(), note_type: z.enum([...markdownNoteTypes,"applet"]).optional(),
        parent_id: entityId.nullable().optional() }).strict(),
      run: async ({ parent_id, ...input }) => {
        checkScope()
        return writeJazzNote(boardId, { ...input, parent_id: parent_id === undefined ? workingFolder : parent_id })
      },
    }),
    defineTool({
      name: "edit_note",
      description: "Edit exactly one field: title, markdown body of an ordinary note, or validated applet_source. Read the current version and reuse the request ID for identical retries.",
      parameters: z.object({
        entity_id: entityId, expected_version: z.number().int().positive(),
        request_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
        title: z.string().max(2000).optional(), markdown: z.string().max(16000).optional(), applet_source:z.string().max(16000).optional(),
      }).strict().refine(args => [args.title,args.markdown,args.applet_source].filter(v=>v!==undefined).length===1,
        "Supply exactly one of title, markdown or applet_source"),
      run: async ({ entity_id, expected_version, request_id, title, markdown, applet_source }) => {
        checkScope()
        return patchJazzCanvasMarkdown(boardId, entity_id, expected_version, request_id,
          title !== undefined ? { label_markdown: title } : applet_source!==undefined ? {applet_source} : { content_markdown: markdown! })
      },
    }),
  ]
}
