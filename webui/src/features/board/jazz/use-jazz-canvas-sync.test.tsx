import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { asNodeId, createCanvasStore, type CanvasStore } from "@canvas-harness/core"
import { InMemoryEngine } from "@/features/board/persist/local/in-memory-engine"
import { JazzNoteOutbox } from "./jazz-note-outbox"
import { useJazzCanvasSync } from "./use-jazz-canvas-sync"
import { JazzCanvasApiError, type JazzCanvasRecord, type JazzCanvasSnapshot } from "./jazz-canvas-api"
import { currentJazzIdentity } from "./jazz-auth-client"
import { getLocalStores, createLocalStores } from "@/features/local-stores"
import { loadJazzCanvas, patchJazzCanvasMarkdown, subscribeJazzCanvas } from "./jazz-canvas-api"


vi.mock("./jazz-auth-client", () => ({ currentJazzIdentity: vi.fn() }))
vi.mock("@/features/local-stores", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/local-stores")>()
  return { ...actual, getLocalStores: vi.fn() }
})
vi.mock("./jazz-canvas-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./jazz-canvas-api")>()
  return {
    ...actual,
    loadJazzCanvas: vi.fn(),
    patchJazzCanvasMarkdown: vi.fn(),
    subscribeJazzCanvas: vi.fn(() => () => {}),
    createJazzCanvasEntity: vi.fn(),
    deleteJazzCanvasEntity: vi.fn(),
    updateJazzCanvasEntity: vi.fn(),
  }
})


const BOARD_ID = "board-a"
const ACCOUNT_ID = "account-a"
const NOTE_ID = "note-a"
const identity = { accountId: ACCOUNT_ID, id: "subject-a", name: "Account A" }


const record = (version = 3, markdown = "committed", withContent = true): JazzCanvasRecord => ({
  id: NOTE_ID,
  boardId: BOARD_ID,
  kind: "node",
  version,
  updatedBy: "writer-a",
  payload: {
    id: NOTE_ID,
    graphUid: BOARD_ID,
    type: "note",
    version,
    label: { markdown: "Note" },
    ...(withContent ? { content: { markdown } } : {}),
    style: { type: "rectangle" },
    properties: {
      nodePosition: { type: "position", position: { x: 0, y: 0 } },
      nodeSize: { type: "size", size: { width: 240, height: 120 } },
    },
  },
})


const snapshot = (entry = record(), role: "owner" | "member" | "viewer" = "owner"): JazzCanvasSnapshot => ({
  board_id: BOARD_ID,
  role,
  entities: [entry],
})


describe("useJazzCanvasSync", () => {
  let container: HTMLDivElement
  let root: Root
  let store: CanvasStore
  let engine: InMemoryEngine
  let callbacks: { roles: string[]; errors: string[]; ready: number }


  beforeEach(() => {
    container = document.createElement("div")
    document.body.appendChild(container)
    root = createRoot(container)
    store = createCanvasStore()
    engine = new InMemoryEngine()
    ;(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
    callbacks = { roles: [], errors: [], ready: 0 }
    vi.clearAllMocks()
    vi.mocked(getLocalStores).mockResolvedValue(createLocalStores(engine))
    vi.mocked(currentJazzIdentity).mockResolvedValue(identity)
    vi.mocked(loadJazzCanvas).mockResolvedValue(snapshot())
    vi.mocked(subscribeJazzCanvas).mockImplementation(() => () => {})
    vi.mocked(patchJazzCanvasMarkdown).mockImplementation(async (_board, id, version, requestId, patch) => {
      if (!("content_markdown" in patch)) throw new Error("Expected content patch")
      return {
        ...record(version + 1, patch.content_markdown), id, version: version + 1,
        updatedBy: ACCOUNT_ID, requestId, previousVersion: version, replayed: false,
        receiptId: "receipt", eventId: "event",
      }
    })
  })


  afterEach(async () => {
    await act(async () => root.unmount())
    container.remove()
    engine.close()
    vi.restoreAllMocks()
  })


  const mount = (): void => {
    const Probe = (): null => {
      useJazzCanvasSync(store, BOARD_ID, true, null, {
        onRole: (role) => callbacks.roles.push(String(role)),
        onReady: () => { callbacks.ready += 1 },
        onError: (message) => callbacks.errors.push(message),
        onAccessRemoved: () => {},
      })
      return null
    }
    act(() => root.render(<Probe />))
  }


  const waitForReady = async (): Promise<void> => {
    await vi.waitFor(() => expect(callbacks.ready).toBe(1), { timeout: 5000 })
  }


  it("retries a rejected identity initialization and drains only that account", async () => {
    const otherQueue = new JazzNoteOutbox(engine)
    await otherQueue.enqueue({
      accountId: "account-b", boardId: BOARD_ID, entityId: NOTE_ID,
      baseVersion: 3, requestId: "request-b", patch: { content_markdown: "B account" },
    })
    await new JazzNoteOutbox(engine).enqueue({
      accountId: ACCOUNT_ID, boardId: BOARD_ID, entityId: NOTE_ID,
      baseVersion: 3, requestId: "request-a", patch: { content_markdown: "A account" },
    })
    vi.mocked(currentJazzIdentity)
      .mockRejectedValueOnce(new Error("temporary identity failure"))
      .mockResolvedValue(identity)
    mount()
    await waitForReady()
    await vi.waitFor(() => expect(patchJazzCanvasMarkdown).toHaveBeenCalledTimes(1))
    expect(patchJazzCanvasMarkdown).toHaveBeenCalledWith(
      BOARD_ID, NOTE_ID, 3, "request-a", { content_markdown: "A account" },
    )
    expect(await new JazzNoteOutbox(engine).list({ accountId: ACCOUNT_ID, boardId: BOARD_ID })).toEqual([])
    expect(await new JazzNoteOutbox(engine).list({ accountId: "account-b", boardId: BOARD_ID }))
      .toHaveLength(1)
  })


  it("journals an explicit empty body and retains it through conflict overlay", async () => {
    mount()
    await waitForReady()
    await act(async () => {
      store.updateNode(asNodeId(NOTE_ID), { content: "" })
    })
    await vi.waitFor(() => expect(patchJazzCanvasMarkdown).toHaveBeenCalledTimes(1))
    expect(patchJazzCanvasMarkdown).toHaveBeenCalledWith(
      BOARD_ID, NOTE_ID, 3, expect.any(String), { content_markdown: "" },
    )
    expect(vi.mocked((await import("./jazz-canvas-api")).updateJazzCanvasEntity)).not.toHaveBeenCalled()
  })


  it("paints a pending draft over a missing content object before freezing on conflict", async () => {
    const outbox = new JazzNoteOutbox(engine)
    const draft = await outbox.enqueue({
      accountId: ACCOUNT_ID, boardId: BOARD_ID, entityId: NOTE_ID,
      baseVersion: 3, requestId: "request-draft", patch: { content_markdown: "recover me" },
    })
    await outbox.markConflict(draft)
    vi.mocked(loadJazzCanvas).mockResolvedValue(snapshot(record(4, "collaborator C", false)))
    mount()
    await waitForReady()
    await vi.waitFor(() => expect(store.getNode(asNodeId(NOTE_ID))?.content).toBe("recover me"))
    expect(callbacks.roles.at(-1)).toBe("viewer")
    expect(callbacks.errors.some((message) => message.includes("Copy local draft"))).toBe(true)
    expect(patchJazzCanvasMarkdown).not.toHaveBeenCalled()
    expect((await outbox.list({ accountId: ACCOUNT_ID, boardId: BOARD_ID })).map((row) => row.state))
      .toEqual(["conflict"])
  })


  it("keeps later queued drafts intact when the first request conflicts", async () => {
    const outbox = new JazzNoteOutbox(engine)
    await outbox.enqueue({
      accountId: ACCOUNT_ID, boardId: BOARD_ID, entityId: NOTE_ID,
      baseVersion: 3, requestId: "chain-a", patch: { content_markdown: "offline A" },
    })
    await outbox.enqueue({
      accountId: ACCOUNT_ID, boardId: BOARD_ID, entityId: NOTE_ID,
      baseVersion: 3, requestId: "chain-b", patch: { content_markdown: "offline B" },
    })
    vi.mocked(loadJazzCanvas).mockResolvedValue(snapshot(record(4, "collaborator C")))
    vi.mocked(patchJazzCanvasMarkdown).mockRejectedValue(new JazzCanvasApiError(409, "conflict"))
    mount()
    await waitForReady()
    await vi.waitFor(() => expect(patchJazzCanvasMarkdown).toHaveBeenCalledTimes(1))
    expect(patchJazzCanvasMarkdown).toHaveBeenCalledWith(
      BOARD_ID, NOTE_ID, 3, "chain-a", { content_markdown: "offline A" },
    )
    expect((await outbox.list({ accountId: ACCOUNT_ID, boardId: BOARD_ID })).map(({ requestId, state }) => [requestId, state]))
      .toEqual([["chain-a", "conflict"], ["chain-b", "pending"]])
    expect((await outbox.list({ accountId: ACCOUNT_ID, boardId: BOARD_ID })).filter((row) => row.entityId === NOTE_ID).at(-1)?.patch.content_markdown)
      .toBe("offline B")
    await vi.waitFor(() => expect(store.getNode(asNodeId(NOTE_ID))?.content).toBe("offline B"))
    expect(callbacks.errors.some((message) => message.includes("Copy local draft"))).toBe(true)
    expect(callbacks.roles.at(-1)).toBe("viewer")

    await act(async () => root.unmount())
    store = createCanvasStore()
    root = createRoot(container)
    callbacks.ready = 0
    mount()
    await waitForReady()
    await vi.waitFor(() => expect(store.getNode(asNodeId(NOTE_ID))?.content).toBe("offline B"))
    expect(callbacks.roles.at(-1)).toBe("viewer")
    expect(patchJazzCanvasMarkdown).toHaveBeenCalledTimes(1)
  })
})
