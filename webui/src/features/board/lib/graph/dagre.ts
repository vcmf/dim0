import dagre from '@dagrejs/dagre'
import type { LayoutAlgorithm } from './settings'
import { dagrePositions } from "../../../../../../integrations/patchboard/packages/jazz-schema/canvas-layout-core"

/** Use the same pure Dagre calculation as the Jazz assistant server. */
export const dagreLayout: LayoutAlgorithm = async (nodes, edges, options) => {
  const sizes = new Map(nodes.map(node => [node.id, {
    w: node.data.properties.nodeSize.size?.width ?? 0,
    h: node.data.properties.nodeSize.size?.height ?? 0,
  }]))
  const positions = dagrePositions(nodes.map(node => node.id), edges, id => sizes.get(id)!,
    options.direction, options.spacing, () => new dagre.graphlib.Graph(), dagre.layout)
  return { nodes: nodes.map(node => ({ ...node, position: positions.get(node.id)! })), edges }
}
