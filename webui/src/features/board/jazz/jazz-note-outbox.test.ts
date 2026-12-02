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
})
