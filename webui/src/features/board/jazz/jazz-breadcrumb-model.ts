import { isBoardContentKind, type BoardContentItem } from "@/features/board/api/list-board-contents"
import type { JazzCanvasRecord } from "./jazz-canvas-api"


export type JazzBreadcrumbItem = BoardContentItem & { version: number }


/** Project authorized snapshot records into original breadcrumb inputs. */
export function jazzBreadcrumbItems(records: JazzCanvasRecord[]): JazzBreadcrumbItem[] {
  return records.flatMap(record => {
    if (record.kind !== "node") return []
    const payload = record.payload
    const style = payload.style
    const kind = style && typeof style === "object" && "type" in style ? style.type : null
    if (typeof kind !== "string" || !isBoardContentKind(kind)) return []
    const label = payload.label
    const title = label && typeof label === "object" && "markdown" in label && typeof label.markdown === "string" ? label.markdown : null
    return [{ id: record.id, kind, label: title, parentId: typeof payload.parentId === "string" ? payload.parentId : null, version: record.version }]
  })
}
