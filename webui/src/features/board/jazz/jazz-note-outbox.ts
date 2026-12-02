import type { StorageEngine } from "@/features/board/persist/local/engine"
import type { JazzNoteOutboxRecord } from "@/features/board/persist/local/idb"


export type JazzNotePatch = { content_markdown: string }

export type JazzNoteOutboxScope = {
  accountId: string
  boardId: string
}


const accountBoardKey = ({ accountId, boardId }: JazzNoteOutboxScope) =>
  JSON.stringify([accountId, boardId])


/** Persist immutable, account-scoped Markdown patches until Jazz confirms or conflicts. */
export class JazzNoteOutbox {
  private readonly engine: StorageEngine


  constructor(engine: StorageEngine) {
    this.engine = engine
  }


  /** Journal a body edit before the caller starts its network debounce. */
  async enqueue(input: JazzNoteOutboxScope & {
    entityId: string
    baseVersion: number
    requestId: string
    patch: JazzNotePatch
  }): Promise<JazzNoteOutboxRecord> {
    const accountBoard = accountBoardKey(input)
    const entries = await this.engine.list<JazzNoteOutboxRecord>("jazz_note_outbox", {
      index: "by-account-board",
      range: { lower: accountBoard, upper: accountBoard },
    })
    const entityEntries = entries.filter((entry) => entry.entityId === input.entityId)
    const expectedVersion = entityEntries.length
      ? Math.max(...entityEntries.map((entry) => entry.expectedVersion)) + 1
      : input.baseVersion
    const entry: JazzNoteOutboxRecord = {
      id: JSON.stringify([input.accountId, input.boardId, input.entityId, input.requestId]),
      accountBoard,
      accountId: input.accountId,
      boardId: input.boardId,
      entityId: input.entityId,
      expectedVersion,
      requestId: input.requestId,
      patch: structuredClone(input.patch),
      state: "pending",
      createdAt: Date.now(),
    }
    await this.engine.put("jazz_note_outbox", entry)
    return entry
  }


  /** Return durable drafts and pending operations in deterministic per-note order. */
  async list(scope: JazzNoteOutboxScope): Promise<JazzNoteOutboxRecord[]> {
    const key = accountBoardKey(scope)
    const entries = await this.engine.list<JazzNoteOutboxRecord>("jazz_note_outbox", {
      index: "by-account-board",
      range: { lower: key, upper: key },
    })
    return entries.sort((a, b) => a.createdAt - b.createdAt ||
      a.entityId.localeCompare(b.entityId) || a.expectedVersion - b.expectedVersion)
  }


  /** Remove an entry only after a confirmed matching Jazz receipt. */
  async acknowledge(entry: JazzNoteOutboxRecord, receipt: {
    id: string
    version: number
    requestId?: string
  }): Promise<void> {
    if (receipt.id !== entry.entityId || receipt.version !== entry.expectedVersion + 1 ||
        (receipt.requestId !== undefined && receipt.requestId !== entry.requestId)) {
      throw new Error("Jazz note patch receipt does not match the journal entry")
    }
    await this.engine.delete("jazz_note_outbox", entry.id)
  }


  /** Keep a stale draft available for recovery instead of rebasing over another writer. */
  async markConflict(entry: JazzNoteOutboxRecord): Promise<void> {
    await this.engine.put("jazz_note_outbox", { ...entry, state: "conflict" })
  }
}
