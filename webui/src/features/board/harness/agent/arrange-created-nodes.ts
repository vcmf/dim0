import { asNodeId, type CanvasStore, type Edge } from "@canvas-harness/core"
import type { LinkEdge, NoteNode } from "@/features/board/types/flow"
import { autoLayout } from "@/features/board/lib/graph/auto-layout"
import { defaultLayoutOptions, type Direction } from "@/features/board/lib/graph/settings"
import { offsetToOrigin, originBeneath } from "./beneath-border"


import { layoutCluster, bboxCenter, type XY, type SizeOf, type SimpleEdge } from "../../../../../../integrations/patchboard/packages/jazz-schema/canvas-layout-core"


/** The node id at an edge end, or null for a free (unattached) endpoint. */
const endNodeId = (end: Edge["source"]): string | null =>
  "nodeId" in end ? String(end.nodeId) : null


/**
 * Run a single Dagre pass over a subset of nodes and return top-left positions.
 * Dagre reads geometry from `data.properties.nodeSize.size`, so that's all we
 * shape onto the flow node.
 */
const runDagre = async (
  ids: string[],
  edges: SimpleEdge[],
  sizeOf: SizeOf,
  direction: Direction,
): Promise<Map<string, XY>> => {
  const idSet = new Set(ids)
  const flowNodes = ids.map((id) => {
    const s = sizeOf(id)
    return {
      id,
      position: { x: 0, y: 0 },
      data: { properties: { nodeSize: { size: { width: s.w, height: s.h } } } },
    } as unknown as NoteNode
  })
  const flowEdges = edges
    .filter((e) => idSet.has(e.source) && idSet.has(e.target))
    .map((e) => ({ id: `${e.source}->${e.target}`, source: e.source, target: e.target }) as unknown as LinkEdge)

  const { nodes: laid } = await autoLayout(flowNodes, flowEdges, { ...defaultLayoutOptions, direction })
  return new Map(laid.map((n) => [n.id, { x: n.position.x, y: n.position.y }]))
}


/**
 * Lay out a subset of nodes (mindmap-first, Dagre-LR fallback), returning
 * top-left positions keyed by id. Empty map for < 2 present nodes. Edges are the
 * links whose BOTH ends are in the set. Shared by the create-arrange and the
 * on-demand `arrange` tool.
 */
const layoutNodes = async (store: CanvasStore, ids: string[]): Promise<Map<string, XY>> => {
  const present = ids.filter((id) => store.getNode(asNodeId(id)))
  if (present.length < 2) return new Map()
  const idSet = new Set(present)
  const sizeOf: SizeOf = (id) => {
    const n = store.getNode(asNodeId(id))
    return n ? { w: n.w, h: n.h } : { w: 0, h: 0 }
  }
  const edges: SimpleEdge[] = []
  for (const e of store.getAllEdges()) {
    const s = endNodeId(e.source)
    const t = endNodeId(e.target)
    if (s && t && idSet.has(s) && idSet.has(t)) edges.push({ source: s, target: t })
  }
  return layoutCluster(present, edges, sizeOf, runDagre)
}


/**
 * Arrange the nodes an agent turn just created — the frontend analog of the
 * backend's post-turn `rearrange_created_notes`. Without this, every
 * `write_note` lands at (0,0) and a mindmap collapses to a single point.
 *
 * Tries a centered bidirectional mindmap layout; falls back to flat Dagre LR for
 * non-tree graphs. The result is translated to sit just below existing board
 * content and written back in one local batch, so it snaps into place after the
 * turn (as the system prompt promises). Single-node turns are left untouched.
 */
export const arrangeCreatedNodes = async (store: CanvasStore, createdIds: string[]): Promise<void> => {
  const positions = await layoutNodes(store, createdIds)
  if (positions.size === 0) return

  // Translate the laid-out cluster below existing (non-created) content — the
  // same placement rule the mindmap-apply drain uses (originBeneath).
  const ids = new Set(createdIds)
  const others = store.getAllNodes().filter((n) => !ids.has(String(n.id)))
  const { x: dx, y: dy } = offsetToOrigin([...positions.values()], originBeneath(others))

  store.batch(() => {
    for (const [id, p] of positions) {
      store.updateNode(asNodeId(id), { x: p.x + dx, y: p.y + dy })
    }
  })
}


/**
 * On-demand tidy of EXISTING nodes (the `arrange` tool): re-lays-out `ids` and
 * keeps the tidied cluster centered where it currently sits — it reorganizes in
 * place rather than relocating the cluster beneath other content. Returns how
 * many nodes were moved (0 for < 2 present). Same layout engine as create-arrange.
 */
export const arrangeNodesInPlace = async (store: CanvasStore, ids: string[]): Promise<number> => {
  const positions = await layoutNodes(store, ids)
  if (positions.size === 0) return 0

  // Re-read nodes after the await; drop any removed concurrently (sync/user delete)
  // so the write-back can't throw on a missing node.
  const laid = [...positions.entries()].flatMap(([id, p]) => {
    const n = store.getNode(asNodeId(id))
    return n ? [{ id, x: p.x, y: p.y, w: n.w, h: n.h, curX: n.x, curY: n.y }] : []
  })
  if (laid.length === 0) return 0
  const laidCenter = bboxCenter(laid)
  const curCenter = bboxCenter(laid.map((n) => ({ x: n.curX, y: n.curY, w: n.w, h: n.h })))
  const dx = curCenter.x - laidCenter.x
  const dy = curCenter.y - laidCenter.y

  store.batch(() => {
    for (const n of laid) store.updateNode(asNodeId(n.id), { x: n.x + dx, y: n.y + dy })
  })
  return laid.length
}
