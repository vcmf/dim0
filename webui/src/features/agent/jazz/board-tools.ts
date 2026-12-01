import { readJazzAppletState, writeJazzAppletState } from "@/features/applet/render/jazz-applet-state-client"
import { z } from "zod"
import { defineTool } from "../engine/types"
import { createDefaultNote } from "@/features/board/types/note"
import { createJazzCanvasEntity, getJazzCanvasEntity, loadJazzCanvas, searchJazzCanvasNotes, patchJazzCanvasMarkdown } from "@/features/board/jazz/jazz-canvas-api"


const entityId = z.string().regex(/^(?:[a-f0-9]{32}|[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})$/i)


/** Bind the turn to one verified board/layer. Every write awaits a server commit. */
export function jazzBoardTools(boardId: string, rootId: string | null, writable: boolean, checkScope: () => void) {
  const reads = [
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
      description: "List authorized board entities in all folders with IDs, titles and versions (500 maximum).",
      parameters: z.object({}).strict(),
      run: async () => {
        checkScope()
        const { entities } = await loadJazzCanvas(boardId)
        return entities.map(({ id, version, kind, payload }) => ({
          id, version, kind, label: payload.label, parentId: payload.parentId ?? null,
        }))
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
      description: "Create a rectangle note in the current folder. Supply a fresh UUID, title, markdown and world coordinates. After an uncertain result read that ID before retrying.",
      parameters: z.object({ id: entityId, title: z.string().max(2000), markdown: z.string().max(16000), x: z.number(), y: z.number() }).strict(),
      run: async ({ id, title, markdown, x, y }) => {
        checkScope()
        const note = createDefaultNote({ boardId })
        note.id = id
        note.label = { markdown: title }
        note.content = { markdown }
        if (rootId) note.parentId = rootId
        note.properties.nodePosition.position = { x, y }
        const result = await createJazzCanvasEntity(boardId, "node", note)
        return { id: result.id, version: result.version, updatedBy: result.updatedBy }
      },
    }),
    defineTool({
      name: "edit_note",
      description: "Edit exactly one field: title or markdown body of an ordinary note (not executable source). Read the current version and reuse the request ID for identical retries.",
      parameters: z.object({
        entity_id: entityId, expected_version: z.number().int().positive(),
        request_id: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
        title: z.string().max(2000).optional(), markdown: z.string().max(16000).optional(),
      }).strict().refine(args => (args.title !== undefined) !== (args.markdown !== undefined),
        "Supply exactly one of title or markdown"),
      run: async ({ entity_id, expected_version, request_id, title, markdown }) => {
        checkScope()
        return patchJazzCanvasMarkdown(boardId, entity_id, expected_version, request_id,
          title !== undefined ? { label_markdown: title } : { content_markdown: markdown! })
      },
    }),
  ]
}
