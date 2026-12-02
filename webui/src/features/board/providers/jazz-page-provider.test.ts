import { beforeEach, describe, expect, it, vi } from "vitest"
import type { JazzCanvasRecord } from "../jazz/jazz-canvas-api"
import { useBoardAppStore } from "../harness/store/board-app-store"
import { createDefaultNote, type Note } from "../types/note"
import {
  asJazzSheet,
  createJazzPageProvider,
  jazzSheetToPage,
  patchJazzSheetField,
  updateJazzSheetIcon,
} from "./jazz-page-provider"


const api = vi.hoisted(() => ({
  loadJazzCanvas: vi.fn(),
  getJazzCanvasEntity: vi.fn(),
  createJazzCanvasEntity: vi.fn(),
  patchJazzCanvasMarkdown: vi.fn(),
  updateJazzCanvasEntity: vi.fn(),
}))

vi.mock("@/features/board/jazz/jazz-canvas-api", () => api)


function record(boardId: string, id: string, note: Note, version = 3): JazzCanvasRecord {
  note.id = id
  note.graphUid = boardId
  return {
    id,
    boardId,
    kind: "node",
    payload: note as unknown as Record<string, unknown>,
    version,
    updatedBy: "user",
  }
}


function sheet(boardId: string, id: string, title: string): JazzCanvasRecord {
  const note = createDefaultNote({ boardId, nodeType: "sheet" })
  note.label = { markdown: title }
  note.content = { markdown: "# Intro\n\n- first\n- second" }
  return record(boardId, id, note)
}


describe("Jazz page provider", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    useBoardAppStore.setState({ boardId: "b", boardRole: "owner", canEdit: true })
  })

  it("looks up sheets across folders and filters out other and foreign records", async () => {
    const first = sheet("b", "s1", "Alpha")
    first.payload.parentId = "folder-a"
    const second = sheet("b", "s2", "Beta")
    second.payload.parentId = "folder-b"
    const rect = record("b", "r1", createDefaultNote({ boardId: "b" }))
    const foreign = sheet("other", "s3", "Secret")
    api.loadJazzCanvas.mockResolvedValue({ board_id: "b", entities: [first, second, rect, foreign] })

    const pages = await createJazzPageProvider({ boardId: "b" }).list("bEt")

    expect(api.loadJazzCanvas).toHaveBeenCalledWith("b")
    expect(pages.map((page) => page.id)).toEqual(["s2"])
  })

  it("rejects malformed, cross-board, non-node, and non-sheet records", () => {
    const valid = sheet("b", "s1", "Sheet")
    expect(asJazzSheet("b", valid)?.id).toBe("s1")
    expect(asJazzSheet("b", { ...valid, boardId: "other" })).toBeNull()
    expect(asJazzSheet("b", { ...valid, kind: "link" })).toBeNull()
    expect(asJazzSheet("b", { ...valid, payload: { ...valid.payload, graphUid: "other" } })).toBeNull()
    expect(asJazzSheet("b", { ...valid, payload: { ...valid.payload, id: "other" } })).toBeNull()
    expect(asJazzSheet("b", { ...valid, payload: { ...valid.payload, style: [] } })).toBeNull()
  })

  it("maps title, icon and a 240 character snippet without mapping folder parent", () => {
    const item = sheet("b", "s1", "  Page title  ")
    const note = item.payload as unknown as Note
    note.parentId = "folder-1"
    note.properties.iconData = { type: "icon", icon: { type: "phosphor", name: "Star", color: null } }
    note.content = { markdown: `# Heading\n\n${"x".repeat(300)}` }

    const page = jazzSheetToPage(note)

    expect(page.title).toBe("Page title")
    expect(page.icon).toEqual(note.properties.iconData.icon)
    expect(page.snippet).toHaveLength(240)
    expect(page.parentId).toBeUndefined()
  })

  it("returns null for missing or foreign get results", async () => {
    api.getJazzCanvasEntity.mockResolvedValueOnce(null).mockResolvedValueOnce(sheet("other", "x", "Foreign"))
    const provider = createJazzPageProvider({ boardId: "b" })
    expect(await provider.get("missing")).toBeNull()
    expect(await provider.get("x")).toBeNull()
  })

  it("creates a trimmed top-level sheet and returns its committed id", async () => {
    api.createJazzCanvasEntity.mockImplementation(async (_boardId: string, _kind: string, payload: Note) =>
      record("b", payload.id, payload))

    const page = await createJazzPageProvider({ boardId: "b" }).create({ title: "  New Sheet  " })

    expect(api.createJazzCanvasEntity).toHaveBeenCalledTimes(1)
    const [, kind, payload] = api.createJazzCanvasEntity.mock.calls[0] as [string, string, Note]
    expect(kind).toBe("node")
    expect(payload.label?.markdown).toBe("New Sheet")
    expect(payload.content?.markdown).toBe("")
    expect(payload.parentId).toBeUndefined()
    expect(page.id).toBe(payload.id)
  })

  it("rejects nested creation before making a request", async () => {
    await expect(createJazzPageProvider({ boardId: "b" }).create({ title: "Child", parentId: "folder" }))
      .rejects.toThrow("Nested Sheet creation is not available yet")
    expect(api.createJazzCanvasEntity).not.toHaveBeenCalled()
  })

  it("denies viewer create and patch before network access", async () => {
    useBoardAppStore.setState({ boardRole: "viewer", canEdit: false })
    await expect(createJazzPageProvider({ boardId: "b" }).create({ title: "Denied" })).rejects.toThrow()
    await expect(patchJazzSheetField("b", "s1", 3, "request-1", "body", "draft"))
      .rejects.toThrow()
    expect(api.createJazzCanvasEntity).not.toHaveBeenCalled()
    expect(api.patchJazzCanvasMarkdown).not.toHaveBeenCalled()
  })

  it("patches the requested field with the caller's exact version and request id", async () => {
    const original = sheet("b", "s1", "Old")
    api.patchJazzCanvasMarkdown.mockRejectedValue(new Error("version conflict"))

    await expect(patchJazzSheetField("b", "s1", original.version, "stable-request", "title", "Draft"))
      .rejects.toThrow("version conflict")

    expect(api.patchJazzCanvasMarkdown).toHaveBeenCalledWith(
      "b", "s1", 3, "stable-request", { label_markdown: "Draft" },
    )
    expect(api.getJazzCanvasEntity).not.toHaveBeenCalled()
  })

  it("updates only iconData with CAS while preserving payload and other properties", async () => {
    const original = sheet("b", "s1", "Keep")
    original.payload.extraField = "preserved"
    const note = original.payload as unknown as Note
    note.properties.pinned = { type: "boolean", boolean: true }
    const icon = { type: "icon" as const, icon: { type: "phosphor" as const, name: "Star", color: null } }
    api.updateJazzCanvasEntity.mockImplementation(async (_boardId: string, _id: string, _version: number, payload: Record<string, unknown>) =>
      ({ ...original, payload, version: 4 }))

    const result = await updateJazzSheetIcon("b", original, icon)

    expect(api.updateJazzCanvasEntity).toHaveBeenCalledWith("b", "s1", 3, expect.objectContaining({
      extraField: "preserved",
      properties: expect.objectContaining({ pinned: note.properties.pinned, iconData: icon }),
    }))
    expect(result.record.version).toBe(4)
  })
})
