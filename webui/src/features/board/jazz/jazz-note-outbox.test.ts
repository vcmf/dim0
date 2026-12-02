import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { engineCases } from "@/test/engines"
import type { StorageEngine } from "@/features/board/persist/local/engine"
import { IndexedDbEngine } from "@/features/board/persist/local/indexeddb-engine"
import { JazzNoteOutbox } from "./jazz-note-outbox"


for (const { label, make } of engineCases) describe(`JazzNoteOutbox (${label})`, () => {
  let engine: StorageEngine


  beforeEach(async () => {
    engine = await make()
  })


  afterEach(() => {
    engine.close()
  })


  it("keeps exact request payloads and isolates account/board scope", async () => {
    const queue = new JazzNoteOutbox(engine)
    const first = await queue.enqueue({
      accountId: "account-a", boardId: "board-a", entityId: "note-a",
      baseVersion: 4, requestId: "request-one", patch: { content_markdown: "draft one" },
    })
    const second = await queue.enqueue({
      accountId: "account-a", boardId: "board-a", entityId: "note-a",
      baseVersion: 4, requestId: "request-two", patch: { content_markdown: "draft two" },
    })

    expect(first.expectedVersion).toBe(4)
    expect(second.expectedVersion).toBe(5)
    expect(await new JazzNoteOutbox(engine).list({ accountId: "account-a", boardId: "board-a" }))
      .toEqual([first, second])
    expect(await queue.list({ accountId: "account-b", boardId: "board-a" })).toEqual([])
    expect(await queue.list({ accountId: "account-a", boardId: "board-b" })).toEqual([])

    await queue.acknowledge(first, { id: "note-a", version: 5 })
    expect(await queue.list({ accountId: "account-a", boardId: "board-a" })).toEqual([second])
  })


  it("retains a conflicting local draft and refuses a mismatched receipt", async () => {
    const queue = new JazzNoteOutbox(engine)
    const entry = await queue.enqueue({
      accountId: "account-a", boardId: "board-a", entityId: "note-a",
      baseVersion: 3, requestId: "request-conflict", patch: { content_markdown: "local draft" },
    })

    await expect(queue.acknowledge(entry, { id: "note-a", version: 9 }))
      .rejects.toThrow("receipt does not match")
    await queue.markConflict(entry)

    expect((await queue.list({ accountId: "account-a", boardId: "board-a" }))[0])
      .toMatchObject({ state: "conflict", expectedVersion: 3, patch: { content_markdown: "local draft" } })
  })


  it("acknowledges an ordered chain only from its head", async () => {
    const queue = new JazzNoteOutbox(engine)
    const first = await queue.enqueue({
      accountId: "account-a", boardId: "board-a", entityId: "note-a",
      baseVersion: 3, requestId: "request-a", patch: { content_markdown: "A" },
    })
    const second = await queue.enqueue({
      accountId: "account-a", boardId: "board-a", entityId: "note-a",
      baseVersion: 3, requestId: "request-b", patch: { content_markdown: "B" },
    })

    await expect(queue.acknowledge(second, { id: "note-a", version: 5, previousVersion: 4 }))
      .rejects.toThrow("receipt does not match")
    expect(await queue.list({ accountId: "account-a", boardId: "board-a" })).toEqual([first, second])
    await queue.acknowledge(first, { id: "note-a", version: 4, previousVersion: 3 })
    await queue.acknowledge(second, { id: "note-a", version: 5, previousVersion: 4 })
    expect(await queue.list({ accountId: "account-a", boardId: "board-a" })).toEqual([])
  })


  it.skipIf(label === "InMemoryEngine")("allocates concurrent note versions contiguously", async () => {
    const queue = new JazzNoteOutbox(engine)
    const entries = await Promise.all(["one", "two", "three"].map((requestId) => queue.enqueue({
      accountId: "account-a", boardId: "board-a", entityId: "note-a",
      baseVersion: 7, requestId, patch: { content_markdown: requestId },
    })))
    expect(entries.map((entry) => entry.expectedVersion).sort((a, b) => a - b)).toEqual([7, 8, 9])
    expect(new Set(entries.map((entry) => entry.id)).size).toBe(3)
  })
})


describe("JazzNoteOutbox (IndexedDB restart)", () => {
  it("restores the same immutable patch after closing and reopening the database", async () => {
    const dbName = `jazz-note-outbox-${crypto.randomUUID()}`
    const firstEngine = await IndexedDbEngine.open(dbName)
    const queue = new JazzNoteOutbox(firstEngine)
    const saved = await queue.enqueue({
      accountId: "account-a", boardId: "board-a", entityId: "note-a",
      baseVersion: 4, requestId: "request-stable", patch: { content_markdown: "offline edit" },
    })
    firstEngine.close()

    const restartedEngine = await IndexedDbEngine.open(dbName)
    try {
      const restored = await new JazzNoteOutbox(restartedEngine).list({ accountId: "account-a", boardId: "board-a" })
      expect(restored).toEqual([saved])
    } finally {
      restartedEngine.close()
    }
  })


  it("preserves a conflicted head and its latest successor across restart", async () => {
    const dbName = `jazz-note-outbox-${crypto.randomUUID()}`
    const firstEngine = await IndexedDbEngine.open(dbName)
    const queue = new JazzNoteOutbox(firstEngine)
    const first = await queue.enqueue({
      accountId: "account-a", boardId: "board-a", entityId: "note-a",
      baseVersion: 3, requestId: "request-a", patch: { content_markdown: "A" },
    })
    const second = await queue.enqueue({
      accountId: "account-a", boardId: "board-a", entityId: "note-a",
      baseVersion: 3, requestId: "request-b", patch: { content_markdown: "B" },
    })
    await queue.markConflict(first)
    firstEngine.close()

    const restartedEngine = await IndexedDbEngine.open(dbName)
    try {
      const restarted = new JazzNoteOutbox(restartedEngine)
      const rows = await restarted.list({ accountId: "account-a", boardId: "board-a" })
      expect(rows).toEqual([{ ...first, state: "conflict" }, second])
      expect(rows.map(({ id, requestId, patch }) => ({ id, requestId, patch })))
        .toEqual([first, second].map(({ id, requestId, patch }) => ({ id, requestId, patch })))
      expect(rows[1].patch.content_markdown).toBe("B")
      expect(await restarted.list({ accountId: "account-b", boardId: "board-a" })).toEqual([])
      expect(await restarted.list({ accountId: "account-a", boardId: "board-b" })).toEqual([])
      await expect(restarted.acknowledge(first, { id: "note-a", version: 4 })).rejects.toThrow()
      await expect(restarted.acknowledge(second, { id: "note-a", version: 5 })).rejects.toThrow()
    } finally {
      restartedEngine.close()
    }
  })


  it("persists an explicit empty Markdown body and validates receipt attribution", async () => {
    const dbName = `jazz-note-outbox-${crypto.randomUUID()}`
    const firstEngine = await IndexedDbEngine.open(dbName)
    const queue = new JazzNoteOutbox(firstEngine)
    const saved = await queue.enqueue({
      accountId: "account-a", boardId: "board-a", entityId: "note-a",
      baseVersion: 4, requestId: "request-empty", patch: { content_markdown: "" },
    })
    firstEngine.close()

    const restartedEngine = await IndexedDbEngine.open(dbName)
    try {
      const restarted = new JazzNoteOutbox(restartedEngine)
      const [restored] = await restarted.list({ accountId: "account-a", boardId: "board-a" })
      expect(restored.patch).toEqual({ content_markdown: "" })
      await expect(restarted.acknowledge(restored, {
        id: "note-a", version: 5, previousVersion: 8, updatedBy: "account-a",
      })).rejects.toThrow("receipt does not match")
      await expect(restarted.acknowledge(restored, {
        id: "note-a", version: 5, previousVersion: 4, updatedBy: "account-b",
      })).rejects.toThrow("receipt does not match")
      expect(await restarted.list({ accountId: "account-a", boardId: "board-a" })).toEqual([saved])
    } finally {
      restartedEngine.close()
    }
  })
})
