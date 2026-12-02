import type { Page, PageProvider } from "@/components/editor/tiptap/page/types"
import {
  createJazzCanvasEntity,
  getJazzCanvasEntity,
  loadJazzCanvas,
  patchJazzCanvasMarkdown,
  updateJazzCanvasEntity,
  type JazzCanvasRecord,
} from "@/features/board/jazz/jazz-canvas-api"
import { useBoardAppStore } from "@/features/board/harness/store/board-app-store"
import { createDefaultNote, type Note } from "../types/note"
import type { BoardPageProviderConfig } from "./board-page-provider"


/** Return a note only when every persisted identity field agrees with the board record. */
export function asJazzSheet(boardId: string, record: JazzCanvasRecord | null): Note | null {
  if (!record || record.boardId !== boardId || record.kind !== "node") return null
  const payload = record.payload
  if (
    payload.id !== record.id ||
    payload.graphUid !== boardId ||
    payload.type !== "note" ||
    typeof payload.style !== "object" ||
    payload.style === null ||
    Array.isArray(payload.style) ||
    !("type" in payload.style) || payload.style.type !== "sheet"
  ) return null

  return payload as Note
}


function snippetFromMarkdown(markdown: string | undefined): string | undefined {
  if (!markdown) return undefined
  const stripped = markdown
    .replace(/^#+\s*/gm, "")
    .replace(/^[-*+]\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim()
  return stripped.slice(0, 240) || undefined
}


/** Map a validated Jazz sheet to an editor page without implying a folder is a page parent. */
export function jazzSheetToPage(note: Note): Page {
  return {
    id: note.id,
    title: note.label?.markdown?.trim() || "Untitled",
    icon: note.properties?.iconData?.icon ?? null,
    snippet: snippetFromMarkdown(note.content?.markdown),
  }
}


function assertCanEdit(boardId: string): void {
  const state = useBoardAppStore.getState()
  if (
    state.boardId !== boardId ||
    (state.boardRole !== "owner" && state.boardRole !== "member") ||
    !state.canEdit
  ) throw new Error("Jazz sheet edit is not allowed in the current board scope")
}


function validatedResult(boardId: string, record: JazzCanvasRecord | null): { record: JazzCanvasRecord; note: Note } {
  const note = asJazzSheet(boardId, record)
  if (!record || !note) throw new Error("Jazz response was not a sheet in the requested board")
  return { record, note }
}


/** Build a PageProvider over authorized Jazz reads and versioned writes. */
export function createJazzPageProvider(config: BoardPageProviderConfig): PageProvider {
  const { boardId, onNavigate } = config

  return {
    async list(query?: string) {
      try {
        const snapshot = await loadJazzCanvas(boardId)
        if (snapshot.board_id !== boardId) return []
        const pages = snapshot.entities
          .map((record) => {
            const note = asJazzSheet(boardId, record)
            return note ? jazzSheetToPage(note) : null
          })
          .filter((page): page is Page => page !== null)
        const q = query?.trim().toLowerCase()
        return q ? pages.filter((page) => page.title.toLowerCase().includes(q)) : pages
      } catch {
        return []
      }
    },

    async get(id: string) {
      try {
        const record = await getJazzCanvasEntity(boardId, id)
        const note = record?.id === id ? asJazzSheet(boardId, record) : null
        return note ? jazzSheetToPage(note) : null
      } catch {
        return null
      }
    },

    async create(opts: { title: string; parentId?: string }) {
      assertCanEdit(boardId)
      if (opts.parentId) throw new Error("Nested Sheet creation is not available yet")

      const note = createDefaultNote({ boardId, nodeType: "sheet" })
      const title = opts.title.trim() || "Untitled"
      note.label = { markdown: title }
      note.content = { markdown: "" }
      const result = await createJazzCanvasEntity(boardId, "node", note as unknown as Record<string, unknown>)
      if (result.id !== note.id) throw new Error("Jazz created sheet identity mismatch")
      return jazzSheetToPage(validatedResult(boardId, result).note)
    },

    onNavigate,
  }
}


/** Read the current authorized Jazz record and validate its board and sheet identity. */
export async function readJazzSheet(
  boardId: string,
  id: string,
): Promise<{ record: JazzCanvasRecord; note: Note } | null> {
  const record = await getJazzCanvasEntity(boardId, id)
  const note = record?.id === id ? asJazzSheet(boardId, record) : null
  return record && note ? { record, note } : null
}


/** Patch one sheet markdown field with the caller's observed CAS version and request id. */
export async function patchJazzSheetField(
  boardId: string,
  id: string,
  expectedVersion: number,
  requestId: string,
  field: "title" | "body",
  markdown: string,
): Promise<{ record: JazzCanvasRecord; note: Note }> {
  assertCanEdit(boardId)
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 1 || !requestId.trim()) throw new Error("Invalid sheet patch identity")
  const record = await patchJazzCanvasMarkdown(
    boardId,
    id,
    expectedVersion,
    requestId,
    field === "title" ? { label_markdown: markdown } : { content_markdown: markdown },
  )
  if (record.id !== id) throw new Error("Jazz patched sheet identity mismatch")
  return validatedResult(boardId, record)
}


/** CAS update the icon while preserving the record's other note and property fields. */
export async function updateJazzSheetIcon(
  boardId: string,
  record: JazzCanvasRecord,
  icon: Note["properties"]["iconData"],
): Promise<{ record: JazzCanvasRecord; note: Note }> {
  assertCanEdit(boardId)
  const note = asJazzSheet(boardId, record)
  if (!note) throw new Error("Jazz record is not a sheet in the requested board")

  const updated = await updateJazzCanvasEntity(boardId, record.id, record.version, {
    ...record.payload,
    properties: {
      ...(note.properties ?? {}),
      iconData: icon,
    },
  })
  if (updated.id !== record.id) throw new Error("Jazz updated sheet identity mismatch")
  return validatedResult(boardId, updated)
}
