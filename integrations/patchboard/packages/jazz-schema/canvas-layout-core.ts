/** Pure layout primitives shared by the existing local canvas and Jazz server.
 * Extracted from the native Dagre + centered mindmap implementation.
 * Callers supply their own Dagre instance; no browser or server runtime dependency.
 */
export type XY = { x: number; y: number }
export type Size = { w: number; h: number }
export type SizeOf = (id: string) => Size
export type SimpleEdge = { source: string; target: string }
export type Direction = "TB" | "LR" | "RL" | "BT"
export const DEFAULT_LAYOUT_SPACING: [number, number] = [75, 150]
type DagreRunner = (ids: string[], edges: SimpleEdge[], sizeOf: SizeOf, direction: Direction) => Promise<Map<string, XY>>

type DagreGraph = {
  setGraph(options: {rankdir: Direction; nodesep: number; ranksep: number}): unknown
  setDefaultEdgeLabel(label: () => object): unknown
  setNode(id: string, value: {width: number; height: number}): unknown
  setEdge(source: string, target: string): unknown
  node(id: string): {x: number; y: number}
}

/** Fresh graph per invocation prevents old edges from leaking into later layouts. */
export function dagrePositions<G extends DagreGraph>(
  ids: string[], edges: SimpleEdge[], sizeOf: SizeOf, direction: Direction,
  spacing: [number, number], makeGraph: () => G, layout: (graph: G) => void,
): Map<string, XY> {
  const graph = makeGraph()
  graph.setDefaultEdgeLabel(() => ({}))
  graph.setGraph({ rankdir: direction, nodesep: spacing[0], ranksep: spacing[1] })
  const selected = new Set(ids)
  for (const id of ids) {
    const size = sizeOf(id)
    graph.setNode(id, { width: size.w, height: size.h })
  }
  for (const edge of edges)
    if (selected.has(edge.source) && selected.has(edge.target)) graph.setEdge(edge.source, edge.target)
  layout(graph)
  return new Map(ids.map(id => {
    const { x, y } = graph.node(id), size = sizeOf(id)
    return [id, { x: x - size.w / 2, y: y - size.h / 2 }]
  }))
}

type Tree = { root: string; childrenOf: Map<string, string[]> }


/** Classify the graph as a single-rooted tree, or null (DAG/cycle/forest). */
const classifyTree = (ids: string[], edges: SimpleEdge[]): Tree | null => {
  const idSet = new Set(ids)
  const indeg = new Map(ids.map((i) => [i, 0]))
  const childrenOf = new Map<string, string[]>(ids.map((i) => [i, []]))
  let edgeCount = 0
  for (const e of edges) {
    if (!idSet.has(e.source) || !idSet.has(e.target)) continue
    indeg.set(e.target, (indeg.get(e.target) ?? 0) + 1)
    childrenOf.get(e.source)!.push(e.target)
    edgeCount += 1
  }
  const roots = ids.filter((i) => (indeg.get(i) ?? 0) === 0)
  if (roots.length !== 1 || edgeCount !== ids.length - 1) return null // not a single-rooted tree

  const root = roots[0]!
  const seen = new Set<string>()
  const stack = [root]
  while (stack.length) {
    const n = stack.pop()!
    if (seen.has(n)) return null // cycle
    seen.add(n)
    for (const c of childrenOf.get(n)!) stack.push(c)
  }
  return seen.size === ids.length ? { root, childrenOf } : null
}


/** Subtree node count for every node, rooted at `root`. */
const subtreeSizes = (root: string, childrenOf: Map<string, string[]>): Map<string, number> => {
  const size = new Map<string, number>()
  const dfs = (n: string): number => {
    let s = 1
    for (const c of childrenOf.get(n) ?? []) s += dfs(c)
    size.set(n, s)
    return s
  }
  dfs(root)
  return size
}


/** All ids in the subtrees rooted at `roots` (inclusive). */
const descendants = (roots: string[], childrenOf: Map<string, string[]>): string[] => {
  const out: string[] = []
  const stack = [...roots]
  while (stack.length) {
    const n = stack.pop()!
    out.push(n)
    for (const c of childrenOf.get(n) ?? []) stack.push(c)
  }
  return out
}


/** Greedy balance: assign each child to the lighter side (ties → right). */
const partition = (children: string[], size: Map<string, number>): { left: string[]; right: string[] } => {
  const sorted = [...children].sort((a, b) => (size.get(b) ?? 1) - (size.get(a) ?? 1))
  const left: string[] = []
  const right: string[] = []
  let lw = 0
  let rw = 0
  for (const c of sorted) {
    const s = size.get(c) ?? 1
    if (rw <= lw) {
      right.push(c)
      rw += s
    } else {
      left.push(c)
      lw += s
    }
  }
  return { left, right }
}


/**
 * Centered mindmap layout: split the root's children left/right by subtree size,
 * lay each half out with Dagre LR, mirror the left half around the root, and
 * stitch at the root. Returns null when the graph isn't a tree with ≥2 root
 * children split across both sides — the caller falls back to flat LR. Mirrors
 * the backend's bidirectional `_component_layout`.
 */
const layoutBidirectional = async (
  ids: string[],
  edges: SimpleEdge[],
  sizeOf: SizeOf, runDagre: DagreRunner,
): Promise<Map<string, XY> | null> => {
  const tree = classifyTree(ids, edges)
  if (!tree) return null
  const { root, childrenOf } = tree
  const rootChildren = childrenOf.get(root) ?? []
  if (rootChildren.length < 2) return null

  const size = subtreeSizes(root, childrenOf)
  const { left, right } = partition(rootChildren, size)
  if (left.length === 0 || right.length === 0) return null

  const rightIds = [root, ...descendants(right, childrenOf)]
  const leftIds = [root, ...descendants(left, childrenOf)]
  const rightPos = await runDagre(rightIds, edges, sizeOf, "LR")
  const leftPos = await runDagre(leftIds, edges, sizeOf, "LR")

  // Mirror the left half horizontally around the root center so it grows leftward.
  const rootCx = leftPos.get(root)!.x + sizeOf(root).w / 2
  const mirrored = new Map<string, XY>()
  for (const [id, p] of leftPos) mirrored.set(id, { x: 2 * rootCx - p.x - sizeOf(id).w, y: p.y })

  // Align the (mirrored) left root onto the right root, then merge.
  const rRoot = rightPos.get(root)!
  const mRoot = mirrored.get(root)!
  const dx = rRoot.x - mRoot.x
  const dy = rRoot.y - mRoot.y

  const final = new Map<string, XY>(rightPos)
  for (const [id, p] of mirrored) {
    if (id !== root) final.set(id, { x: p.x + dx, y: p.y + dy })
  }
  return final
}


/** Existing mindmap-first / Dagre-LR fallback, with optional explicit direction. */
export async function layoutCluster(ids: string[], edges: SimpleEdge[], sizeOf: SizeOf,
  runDagre: DagreRunner, direction: Direction | "auto" = "auto"): Promise<Map<string, XY>> {
  if (ids.length < 2) return new Map()
  if (direction !== "auto") return runDagre(ids, edges, sizeOf, direction)
  return (await layoutBidirectional(ids, edges, sizeOf, runDagre)) ?? (await runDagre(ids, edges, sizeOf, "LR"))
}

/** Center of the union AABB of the given boxes (top-left + size). */
export const bboxCenter = (boxes: ReadonlyArray<{ x: number; y: number; w: number; h: number }>): XY => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const b of boxes) {
    if (b.x < minX) minX = b.x
    if (b.y < minY) minY = b.y
    if (b.x + b.w > maxX) maxX = b.x + b.w
    if (b.y + b.h > maxY) maxY = b.y + b.h
  }
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 }
}


