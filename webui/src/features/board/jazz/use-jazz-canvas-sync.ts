import { useEffect, useRef } from "react"
import { getLocalStores } from "@/features/local-stores"
import { jazzBreadcrumbItems, type JazzBreadcrumbItem } from "./jazz-breadcrumb-model"
import type { CanvasStore, Op } from "@canvas-harness/core"
import type { BoardRole } from "@/features/board/api/get-board"
import type { Graph } from "@/features/board/types/board"
import { nodeToNote } from "../harness/convert/node-to-note"
import { edgeToLink } from "../harness/convert/edge-to-link"
import { applyGraphToStore } from "../harness/persist/snapshot-load"
import { currentJazzIdentity } from "./jazz-auth-client"
import { JazzNoteOutbox } from "./jazz-note-outbox"
import type { JazzNoteOutboxScope } from "./jazz-note-outbox"
import type { JazzNoteOutboxRecord } from "@/features/board/persist/local/idb"
import {
  JazzCanvasApiError,
  createJazzCanvasEntity,
  deleteJazzCanvasEntity,
  loadJazzCanvas,
  patchJazzCanvasMarkdown,
  splitJazzCanvasEntities,
  subscribeJazzCanvas,
  updateJazzCanvasEntity,
  type JazzCanvasRecord,
  type JazzCanvasSnapshot,
} from "./jazz-canvas-api"


const markdownNoteTypes = new Set([
  "rectangle", "text", "sheet", "ellipse", "diamond", "soft-diamond", "tag",
  "layered-circle", "layered-rectangle", "thought-cloud", "capsule", "layered-diamond", "slide",
])


const bodyPatchFrom = (
  current: JazzCanvasRecord | undefined,
  op: Extract<Op, { type: "node.update" }>,
): { content_markdown: string } | null => {
  const style = current?.kind === "node" && current.payload.type === "note"
    ? current.payload.style : undefined
  if (!current || current.kind !== "node" || current.payload.type !== "note" ||
      !style || typeof style !== "object" || Array.isArray(style) ||
      !markdownNoteTypes.has(String((style as Record<string, unknown>).type)) ||
      Object.keys(op.patch).length !== 1 || !Object.hasOwn(op.patch, "content") ||
      typeof op.patch.content !== "string") return null
  return { content_markdown: op.patch.content }
}


type SyncCallbacks = {
  onRole: (role: BoardRole) => void
  onReady: () => void
  onContents?: (items: JazzBreadcrumbItem[]) => void
  onConnection?: (status: "connecting" | "live" | "reconnecting") => void
  onError: (message: string) => void
  onAccessRemoved: (status: 401 | 403) => void
}


/** Bind the Dim0 canvas to Jazz and journal ordinary Markdown body edits offline. */
export function useJazzCanvasSync(
  store: CanvasStore,
  boardId: string | null,
  enabled: boolean,
  rootId: string | null,
  callbacks: SyncCallbacks,
): void {
  const callbacksRef = useRef(callbacks)
  callbacksRef.current = callbacks

  useEffect(() => {
    if (!enabled || !boardId) return

    let disposed = false
    let hydrated = false
    let blocked = false
    let accessClosed = false
    let busy = false
    let debounce: ReturnType<typeof setTimeout> | null = null
    let lastSnapshot: JazzCanvasSnapshot | null = null
    let appliedSignature: string | null = null
    let refreshing = false
    let lastReadError = ""
    const dirty = new Set<string>()
    const versions = new Map<string, JazzCanvasRecord>()
    type OutboxContext = { outbox: JazzNoteOutbox; scope: JazzNoteOutboxScope }
    let outboxReady: Promise<OutboxContext> | null = null
    const getOutbox = (): Promise<OutboxContext> => {
      if (!outboxReady) {
        outboxReady = Promise.all([currentJazzIdentity(), getLocalStores()])
          .then(([identity, stores]) => {
            if (!identity) throw new Error("Sign in is required to journal Jazz board edits")
            const scope: JazzNoteOutboxScope = { accountId: identity.accountId, boardId }
            return { outbox: new JazzNoteOutbox(stores.engine), scope }
          })
          .catch((error: unknown) => {
            outboxReady = null
            throw error
          })
      }
      return outboxReady
    }
    let journalQueue: Promise<void> = Promise.resolve()

    const pendingJournal = async (): Promise<JazzNoteOutboxRecord[]> => {
      await journalQueue
      const { outbox, scope } = await getOutbox()
      return outbox.list(scope)
    }

    const journalBodyEdit = (id: string, patch: { content_markdown: string }, baseVersion: number): Promise<void> => {
      const requestId = crypto.randomUUID()
      const exactPatch = structuredClone(patch)
      const operation = journalQueue.then(async () => {
        const { outbox, scope } = await getOutbox()
        await outbox.enqueue({
          ...scope, entityId: id, baseVersion, requestId, patch: exactPatch,
        })
      })
      journalQueue = operation.catch(() => {})
      return operation
    }

    const conflictMessage = "Editing suspended. Another editor changed this note first. Your Markdown draft is saved on this device. Copy local draft before refreshing. No changes were automatically overwritten."
    const suspendForConflict = (): void => {
      if (disposed || accessClosed || blocked) return
      blocked = true
      callbacksRef.current.onRole("viewer")
      callbacksRef.current.onError(conflictMessage)
    }

    callbacksRef.current.onRole(null)
    callbacksRef.current.onContents?.([])
    callbacksRef.current.onConnection?.("connecting")

    // Loss of CANONICAL READ access is final. Clear old private data before
    // navigating away; a rejected write alone may simply be a viewer action.
    const closeRevokedBoard = (error: unknown): boolean => {
      if (!(error instanceof JazzCanvasApiError) ||
          (error.status !== 401 && error.status !== 403)) return false
      if (disposed || accessClosed) return true
      accessClosed = true
      blocked = true
      if (debounce) clearTimeout(debounce)
      dirty.clear()
      versions.clear()
      const empty: Graph = {
        uid: boardId, type: "graph", nodes: [], edges: [],
        readonly: true, visibility: "private", createdAt: new Date(0).toISOString(),
      }
      applyGraphToStore(store, empty, { mode: "replace" })
      callbacksRef.current.onRole(null)
      callbacksRef.current.onContents?.([])
      callbacksRef.current.onConnection?.("reconnecting")
      callbacksRef.current.onAccessRemoved(error.status)
      return true
    }

    /** Paint a Jazz snapshot overlaid with this account's recoverable local drafts. */
    const applySnapshot = async (snapshot: JazzCanvasSnapshot): Promise<void> => {
      if (disposed || busy || dirty.size > 0 || blocked) return
      const drafts = await pendingJournal()
      if (disposed || busy || dirty.size > 0 || blocked || accessClosed) return
      const hasConflict = drafts.some((row) => row.state === "conflict")
      const signature = snapshot.role + ":" + snapshot.entities
        .map(({ id, version }) => `${id}:${version}`).sort().join("|")
      if (hydrated && signature === appliedSignature && !hasConflict) return
      const { notes, links } = splitJazzCanvasEntities(snapshot)
      callbacksRef.current.onContents?.(jazzBreadcrumbItems(snapshot.entities))
      const inLayer = (item: Record<string, unknown>) =>
        (item.parentId ?? null) === rootId
      const scopedNotes = notes.filter(inLayer).map((note) => structuredClone(note))
      const scopedLinks = links.filter(inLayer)
      const noteById = new Map(scopedNotes.map((note) => [String(note.id), note]))
      for (const draft of drafts) {
        const note = noteById.get(draft.entityId)
        if (!note || note.type !== "note") continue
        const content = note.content
        note.content = {
          ...(content && typeof content === "object" && !Array.isArray(content)
            ? content as Record<string, unknown> : {}),
          markdown: draft.patch.content_markdown,
        }
      }
      const graph: Graph = {
        uid: boardId,
        type: "graph",
        nodes: scopedNotes as unknown as NonNullable<Graph["nodes"]>,
        edges: scopedLinks as unknown as NonNullable<Graph["edges"]>,
        readonly: snapshot.role === "viewer" || hasConflict,
        visibility: "private",
        createdAt: new Date(0).toISOString(),
      }
      // Merge handles deletions from a nonempty snapshot, but the Dim0 merge
      // intentionally treats an EMPTY graph as a transient server failure.
      // A verified complete Jazz stream snapshot is different: empty means
      // all entities were deleted and must clear the board.
      // A complete Jazz snapshot may omit deleted entities while still
      // containing other nodes. Use replace for removals, merge for updates.
      const incoming = new Set([...scopedNotes, ...scopedLinks].map((item) => item.id))
      const removed = [...store.getAllNodes(), ...store.getAllEdges()]
        .some((item) => !incoming.has(String(item.id)))
      const mode = !hydrated || removed || incoming.size === 0 ? "replace" : "merge"
      applyGraphToStore(store, graph, { mode })
      appliedSignature = signature
      versions.clear()
      for (const record of snapshot.entities) versions.set(record.id, record)
      if (!hasConflict) callbacksRef.current.onRole(snapshot.role ?? "viewer")
      if (!hydrated) {
        hydrated = true
        callbacksRef.current.onReady()
      }
      if (hasConflict) suspendForConflict()
    }

    /** Persist only the latest state of each locally changed entity. */
    const flush = async (): Promise<void> => {
      if (disposed || accessClosed || !hydrated || busy || blocked) return
      busy = true
      let attempted = false
      try {
        const queued = await pendingJournal()
        const { outbox, scope } = await getOutbox()
        if (disposed || accessClosed || blocked) return
        if (queued.some((entry) => entry.state === "conflict")) {
          suspendForConflict()
          return
        }
        if (queued.length === 0 && dirty.size === 0) return
        if (queued.length > 0) {
          const identity = await currentJazzIdentity()
          if (!identity || identity.accountId !== scope.accountId) {
            closeRevokedBoard(new JazzCanvasApiError(401, "identity"))
            return
          }
          attempted = true
        }
        for (const entry of queued) {
          if (disposed || accessClosed || blocked) return
          try {
            const receipt = await patchJazzCanvasMarkdown(
              boardId, entry.entityId, entry.expectedVersion, entry.requestId, entry.patch,
            )
            await outbox.acknowledge(entry, receipt)
            if (!disposed && !accessClosed) versions.set(entry.entityId, receipt)
          } catch (error) {
            if (error instanceof JazzCanvasApiError && error.status === 409) {
              await outbox.markConflict(entry)
              suspendForConflict()
            } else {
              callbacksRef.current.onConnection?.("reconnecting")
            }
            if (error instanceof JazzCanvasApiError &&
                (error.status === 401 || error.status === 403)) {
              try { await loadJazzCanvas(boardId) }
              catch (readError) { if (closeRevokedBoard(readError)) return }
            }
            return
          }
        }
        if (disposed || accessClosed || blocked) return
        await journalQueue
        const remaining = await outbox.list(scope)
        if (remaining.some((entry) => entry.state === "conflict")) {
          suspendForConflict()
          return
        }
        if (remaining.length > 0) return
        while (dirty.size > 0 && !disposed && !blocked) {
          const ids = [...dirty]
          dirty.clear()
          const nodeById = new Map(store.getAllNodes().map((node) => [String(node.id), node]))
          const edgeById = new Map(store.getAllEdges().map((edge) => [String(edge.id), edge]))
          // Create nodes before links. Delete links before their endpoint nodes.
          const priority = (id: string): number => {
            if (nodeById.has(id)) return 0
            if (edgeById.has(id)) return 1
            if (versions.get(id)?.kind === "link") return 2
            return 3
          }
          ids.sort((a, b) => priority(a) - priority(b))
          for (const id of ids) {
            if (disposed || accessClosed || blocked) return
            attempted = true
            const current = versions.get(id)
            const node = nodeById.get(id)
            const edge = edgeById.get(id)
            try {
              if (node || edge) {
                const kind = node ? "node" : "link"
                const payload = node ? nodeToNote(node) : edgeToLink(edge!, nodeById)
                const result = current
                  ? await updateJazzCanvasEntity(boardId, id, current.version, payload as unknown as Record<string, unknown>)
                  : await createJazzCanvasEntity(boardId, kind, payload as unknown as Record<string, unknown>)
                versions.set(id, result)
              } else if (current) {
                await deleteJazzCanvasEntity(boardId, id, current.version)
                versions.delete(id)
              }
            } catch (error) {
              // Read authorization decides revocation; a write 403 may merely
              // mean an editor was downgraded to a viewer.
              if (error instanceof JazzCanvasApiError &&
                  (error.status === 401 || error.status === 403)) {
                try { await loadJazzCanvas(boardId) }
                catch (readError) { if (closeRevokedBoard(readError)) return }
              }
              dirty.add(id)
              blocked = true
              // No blind version retry: a 409 means an external agent or human
              // edited the same entity. Keep the local scene intact for review.
              const detail = error instanceof JazzCanvasApiError
                ? (error.code ?? `Jazz ${error.operation} HTTP ${error.status}`)
                : "Jazz write failed"
              callbacksRef.current.onRole("viewer")
              callbacksRef.current.onError(error instanceof JazzCanvasApiError && error.status === 409 && !error.code
                ? `${detail}. Another person or agent changed this card first. Editing suspended; copy your unsaved board draft before reloading. No changes were automatically overwritten.`
                : `${detail}. Editing suspended; local unsaved changes were not discarded. Copy a draft before refreshing.`
              )
              break
            }
          }
        }
      } catch (error) {
        if (!disposed && !accessClosed) {
          callbacksRef.current.onConnection?.("reconnecting")
          callbacksRef.current.onError(error instanceof Error ? error.message : "Unable to save the offline note draft")
        }
      } finally {
        busy = false
        if (attempted && !disposed && !blocked && !accessClosed && dirty.size === 0) {
          // Read-after-write avoids regressing on an SSE snapshot captured
          // before this client finished its serial transaction(s).
          try {
            lastSnapshot = await loadJazzCanvas(boardId)
            await applySnapshot(lastSnapshot)
          } catch (error) {
            if (!closeRevokedBoard(error)) {
              callbacksRef.current.onError(
              `Jazz refresh failed: ${error instanceof Error ? error.message : "unknown error"}`,
            )
            }
          }
        }
      }
    }

    const scheduleFlush = (): void => {
      if (disposed) return
      if (debounce) clearTimeout(debounce)
      debounce = setTimeout(() => { void flush() }, 100)
    }

    const onLocalChange = store.subscribe("change", (batch) => {
      // Undo/redo and durable subtree operations use "history" origin.
      // Only remote hydration is excluded from persistence.
      if (!hydrated || blocked || batch.origin === "remote") return
      let hasGenericChanges = false
      for (const op of batch.ops) {
        if (op.type === "node.add" || op.type === "node.remove") {
          dirty.add(String(op.node.id))
          hasGenericChanges = true
          if (op.type === "node.remove") {
            // CanvasStore may cascade incident edges without a separate edge
            // removal op; record their deletion explicitly in Jazz.
            for (const entry of versions.values()) {
              if (entry.kind === "link" &&
                (entry.payload.source === String(op.node.id) ||
                  entry.payload.target === String(op.node.id))) dirty.add(entry.id)
            }
          }
        } else if (op.type === "edge.add" || op.type === "edge.remove") {
          dirty.add(String(op.edge.id))
          hasGenericChanges = true
        } else if (op.type === "node.update") {
          const id = String(op.id)
          const current = versions.get(id)
          const patch = bodyPatchFrom(current, op)
          if (patch && current) {
            if (op.prev.content === patch.content_markdown) continue
            void journalBodyEdit(id, patch, current.version).then(() => scheduleFlush()).catch((error: unknown) => {
              callbacksRef.current.onError(error instanceof Error ? error.message : "Unable to save the offline note draft")
            })
          } else {
            dirty.add(id)
            hasGenericChanges = true
          }
        } else if (op.type === "edge.update") {
          dirty.add(String(op.id))
          hasGenericChanges = true
        }
      }
      if (hasGenericChanges) scheduleFlush()
    })

    // An initial REST load prevents an upstream SSE proxy from blocking the
    // canvas entirely. Polling is a bounded fallback for edge proxies that
    // buffer event streams (the server still uses native Jazz Db.subscribe).
    const refresh = async (): Promise<void> => {
      if (disposed || refreshing || busy || accessClosed) return
      refreshing = true
      try {
        // Even when a conflict leaves a local draft blocked, continue checking
        // the canonical READ grant. Never paint a remote snapshot over a dirty
        // or conflicted draft, but do evict the board when access is withdrawn.
        const snapshot = await loadJazzCanvas(boardId)
        if (disposed || accessClosed) return
        callbacksRef.current.onConnection?.("live")
        if (!blocked && dirty.size === 0) {
          lastSnapshot = snapshot
          await applySnapshot(snapshot)
          void flush()
        }
        lastReadError = ""
      } catch (error) {
        if (closeRevokedBoard(error)) return
        if (!disposed) callbacksRef.current.onConnection?.("reconnecting")
        const message = error instanceof Error ? error.message : "Jazz canvas unavailable"
        if (message !== lastReadError) callbacksRef.current.onError(message)
        lastReadError = message
      } finally {
        refreshing = false
      }
    }
    void refresh()
    const fallbackPoll = setInterval(() => { void refresh() }, 1500)

    // Jazz Db.subscribe drives this authenticated SSE stream. Stream initial
    // events are full snapshots; on reconnection the same projection converges.
    const unsubscribe = subscribeJazzCanvas(boardId, (snapshot) => {
      if (disposed || accessClosed) return
      callbacksRef.current.onConnection?.("live")
      lastSnapshot = snapshot
      void applySnapshot(snapshot).then(() => flush()).catch((error: unknown) => {
        if (!disposed) callbacksRef.current.onError(error instanceof Error ? error.message : "Unable to restore the local note draft")
      })
    }, (error) => {
      // A transient SSE disconnection is not fatal while authenticated REST
      // refresh is still available. The polling fallback keeps peers current.
      if (!disposed && !hydrated) callbacksRef.current.onError(error.message)
    })

    return () => {
      disposed = true
      clearInterval(fallbackPoll)
      if (debounce) clearTimeout(debounce)
      unsubscribe()
      onLocalChange()
    }
  }, [store, boardId, enabled, rootId])
}
