import type {z} from "zod"
import type {writeArtifactInput,connectorAnchorsInput} from "@/features/agent/jazz/artifact-tool-schemas"
/**
 * Dim0 <-> Patchboard bridge. This is an authenticated HTTP transport over a
 * Jazz-backed domain service, never a second business-data store.
 *
 * Mounted by the opt-in CanvasStore Jazz hook; REST writes are guarded by
 * optimistic versions, while Jazz live-query snapshots arrive via SSE.
 */
export type JazzCanvasRecord = {
  id: string
  boardId: string
  kind: "node" | "link"
  payload: Record<string, unknown>
  version: number
  updatedBy: string
}

export type JazzCanvasSnapshot = {
  board_id: string
  role?: "owner" | "member" | "viewer"
  entities: JazzCanvasRecord[]
}

export class JazzCanvasApiError extends Error {
  readonly status: number
  readonly operation: string

  readonly code?: string

  constructor(status: number, operation: string, code?: string, detail?:string) {
    super(detail ? code+": "+detail : code ?? `Jazz ${operation} failed with HTTP ${status}`)
    this.code = code
    this.name = "JazzCanvasApiError"
    this.status = status
    this.operation = operation
  }
}

const API_ROOT = "/patchboard-private/api/canvas"

/** All requests use the same-origin Better Auth session and no-store caching. */
async function jsonRequest<T>(
  operation: string,
  path: string,
  request?: { method: "POST"; data: Record<string, unknown> },
): Promise<T> {
  const response = await fetch(API_ROOT + path, {
    ...(request ? {
      method: request.method,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(request.data),
    } : { method: "GET" }),
    credentials: "include",
    cache: "no-store",
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null) as { error?: string; detail?:string } | null
    const code = body?.error
    if(code==="APPLET_SOURCE_INVALID")throw new JazzCanvasApiError(response.status,operation,code,typeof body?.detail==="string"?body.detail.slice(0,600):undefined)
    // Surface only documented domain errors, never arbitrary server content.
    throw new JazzCanvasApiError(response.status, operation,
      code && ["USE_MOVE_CANVAS_ENTITIES", "FOLDER_NOT_EMPTY", "FOLDER_TYPE_IMMUTABLE", "ENTITY_HAS_LINKS", "DIAGRAM_REQUEST_CANCELED"].includes(code) ? code : undefined)
  }
  return response.json() as Promise<T>
}

/** Fetch a complete Jazz snapshot for the current authenticated board. */
export function loadJazzCanvas(boardId: string): Promise<JazzCanvasSnapshot> {
  return jsonRequest("load", "?board_id=" + encodeURIComponent(boardId))
}

/** Page assistant reads through the same bounded service as external MCP. */
export function listJazzCanvasEntityPage(boardId: string, offset = 0, limit = 100) {
  return jsonRequest<{ board_id: string; entities: JazzCanvasRecord[]; next_offset: number | null }>(
    "list entities", "/page?" + new URLSearchParams({ board_id: boardId, offset: String(offset), limit: String(limit) }))
}

/** Receive the authenticated Jazz live-query snapshots over a same-origin SSE bridge.
 * EventSource reconnects automatically; snapshots include deletions, not just upserts.
 */
export function subscribeJazzCanvas(
  boardId: string,
  onSnapshot: (snapshot: JazzCanvasSnapshot) => void,
  onError?: (error: Error) => void,
): () => void {
  const source = new EventSource(
    API_ROOT + "/stream?board_id=" + encodeURIComponent(boardId),
    { withCredentials: true },
  )
  source.addEventListener("snapshot", (event) => {
    try {
      const snapshot = JSON.parse((event as MessageEvent<string>).data) as JazzCanvasSnapshot
      if (snapshot.board_id !== boardId) throw new Error("Jazz stream board mismatch")
      splitJazzCanvasEntities(snapshot)
      onSnapshot(snapshot)
    } catch (error) {
      onError?.(error instanceof Error ? error : new Error("Invalid Jazz stream data"))
    }
  })
  source.addEventListener("error", () => {
    onError?.(new Error("Jazz live stream disconnected; reconnect pending"))
  })
  return () => source.close()
}

/** Create a Dim0 node or link in Jazz, retaining its original ID and payload. */
export function createJazzCanvasEntity(
  boardId: string,
  kind: JazzCanvasRecord["kind"],
  payload: JazzCanvasRecord["payload"],
): Promise<JazzCanvasRecord> {
  return jsonRequest("create", "/create", {
    method: "POST",
    data: { board_id: boardId, kind, payload },
  })
}

/** CAS update: prevent concurrent agents from silently overwriting human edits. */
export function updateJazzCanvasEntity(
  boardId: string,
  id: string,
  expectedVersion: number,
  payload: JazzCanvasRecord["payload"],
): Promise<JazzCanvasRecord> {
  return jsonRequest("update", "/update", {
    method: "POST",
    data: { board_id: boardId, entity_id: id, expected_version: expectedVersion, payload },
  })
}

/** Delete only if the caller still has the current Jazz entity revision. */
export function deleteJazzCanvasEntity(
  boardId: string,
  id: string,
  expectedVersion: number,
): Promise<{ id: string; deleted: true }> {
  return jsonRequest("delete", "/delete", {
    method: "POST",
    data: { board_id: boardId, entity_id: id, expected_version: expectedVersion },
  })
}

/** Build Dim0's canonical note/link lists without dropping mini-app properties. */
export function splitJazzCanvasEntities(snapshot: JazzCanvasSnapshot): {
  notes: Record<string, unknown>[]
  links: Record<string, unknown>[]
} {
  const notes: Record<string, unknown>[] = []
  const links: Record<string, unknown>[] = []
  for (const entity of snapshot.entities) {
    if (entity.boardId !== snapshot.board_id || entity.payload.graphUid !== snapshot.board_id ||
        entity.payload.id !== entity.id) throw new Error("Jazz canvas scope mismatch")
    if (entity.kind === "link") {
      if (entity.payload.type !== "link") throw new Error("Invalid Jazz link")
      links.push(entity.payload)
    } else {
      if (entity.payload.type !== "note" && entity.payload.type !== "document") {
        throw new Error("Invalid Jazz node")
      }
      notes.push(entity.payload)
    }
  }
  return { notes, links }
}


/** Read the same committed record as the external get_canvas_entity tool. */
export function getJazzCanvasEntity(boardId: string, id: string): Promise<JazzCanvasRecord | null> {
  const query = new URLSearchParams({ board_id: boardId, entity_id: id })
  return jsonRequest("get", "/entity?" + query)
}


export type JazzCanvasPatchReceipt = JazzCanvasRecord & {
  receiptId: string
  eventId: string
  previousVersion: number
  replayed: boolean
}


/** Edit one markdown field with the same version and receipt contract as MCP. */
export function patchJazzCanvasMarkdown(boardId: string, id: string, version: number, requestId: string,
  patch: { label_markdown: string } | { content_markdown: string } | { applet_source:string }): Promise<JazzCanvasPatchReceipt> {
  return jsonRequest("patch", "/patch", { method: "POST", data: {
    board_id: boardId, entity_id: id, expected_version: version,
    request_id: requestId, field_patch: patch,
  } })
}


export function searchJazzCanvasNotes(boardId: string, query: string, offset?: number) {
  return jsonRequest("search", "/search", { method: "POST", data: { board_id: boardId, query, offset } })
}


/** Create a typed ordinary note using the same semantic operation as OAuth MCP. */
export function writeJazzNote(boardId: string, input: {
  id: string; title: string; markdown: string; x: number; y: number;
  note_type?: string; parent_id?: string | null;
}): Promise<JazzCanvasRecord> {
  return jsonRequest("write note", "/write-note", { method: "POST", data: { board_id: boardId, ...input } })
}


/** Resolve one authorized folder, with explicit caller-local context. */
export function navigateJazzFolder(boardId: string, target: string, currentFolder: string | null) {
  return jsonRequest<{ folder_id: string | null; parent_id: string | null; breadcrumb: unknown[]; children: unknown[] }>(
    "navigate", "/navigate", { method: "POST", data: { board_id: boardId, target, current_folder: currentFolder } })
}

/** Create a folder using the same semantic operation as OAuth MCP. */
export function createJazzFolder(boardId: string, input: {
  id: string; title: string; x: number; y: number; parent_id?: string | null;
}): Promise<JazzCanvasRecord> {
  return jsonRequest("create folder", "/create-folder", { method: "POST", data: { board_id: boardId, ...input } })
}


/** Atomically reparent versioned entities using the shared Jazz batch command. */
export function moveJazzCanvasEntities(boardId: string, input: {
  entities: { entity_id: string; expected_version: number }[];
  parent_id: string | null; request_id: string;
}) {
  return jsonRequest("move entities", "/move", { method: "POST", data: { board_id: boardId, ...input } })
}

/** Create a canonical image or ink node. */
export function createJazzArtifact(boardId:string,input:z.infer<typeof writeArtifactInput>):Promise<JazzCanvasRecord>{
  return jsonRequest("create artifact","/create-artifact",{method:"POST",data:{board_id:boardId,...input}})
}

/** Create a connection using the same semantic operation as OAuth MCP. */
export function createJazzLink(boardId: string, input: {
  id:string; source_id?:string; target_id?:string; anchors?:z.infer<typeof connectorAnchorsInput>;parent_id?:string|null;label?:string;
  path_style?: "bezier" | "straight" | "polyline";
  source_arrowhead?: "none" | "arrow" | "barb" | "arrow-filled";
  target_arrowhead?: "none" | "arrow" | "barb" | "arrow-filled";
}): Promise<JazzCanvasRecord> {
  return jsonRequest("link notes", "/create-link", { method: "POST", data: { board_id: boardId, ...input } })
}

/** Atomically change the existing per-entity group membership. */
export function groupJazzCanvasEntities(boardId: string, input: {
  entities: { entity_id: string; expected_version: number }[];
  mode: "group" | "ungroup"; group_id: string; request_id: string;
}) {
  return jsonRequest("group entities", "/group", { method: "POST", data: { board_id: boardId, ...input } })
}

export type JazzAnswerDiagramCommand = {
  request_id:string; kind:"Mapify"|"Schemify"; parent_id:string|null;
  nodes:{id:string;title:string;markdown:string}[];
  links:{id:string;source_id:string;target_id:string;label:string}[];
}

export type JazzAnswerDiagramReceipt = {
  receiptId:string;entities:{id:string;kind:"node"|"link";version:number;updatedBy:string}[];replayed:boolean
}
export type JazzAnswerDiagramResolution =
  | {status:"committed";receipt:JazzAnswerDiagramReceipt}
  | {status:"pending_original_folder"}
  | {status:"canceled";receiptId:string;requestId:string}

/** Resolve an exact pending command; no canvas entities are created.
 * A missing target is fenced by a durable server receipt before retargeting.
 */
export function resolveJazzAnswerDiagram(boardId:string,command:JazzAnswerDiagramCommand) {
  return jsonRequest<JazzAnswerDiagramResolution>(
    "resolve answer diagram","/resolve-answer-diagram",{method:"POST",data:{board_id:boardId,...command}})
}

/** All nodes, links and layout plus receipt commit in one authorized Jazz transaction. */
export function createJazzAnswerDiagram(boardId:string,command:JazzAnswerDiagramCommand) {
  return jsonRequest<JazzAnswerDiagramReceipt>(
    "create answer diagram","/create-answer-diagram",{method:"POST",data:{board_id:boardId,...command}})
}

/** Preview or commit the shared versioned board layout. */
export function arrangeJazzNotes(boardId: string, input: {
  entities: { entity_id: string; expected_version: number }[];
  direction?: "auto" | "LR" | "RL" | "TB" | "BT"; request_id: string; preview?: boolean; placement?: "below_content";
}) {
  return jsonRequest("arrange notes", "/arrange", { method: "POST", data: { board_id: boardId, ...input } })
}

/** Load versioned diagram guidance from the same authorized board service as MCP. */
export function learnJazzDiagram(boardId:string):Promise<{version:number;guidance:string}> {
  return jsonRequest("learn diagram", "/learn-diagram?board_id="+encodeURIComponent(boardId))
}

export function learnJazzApplet(boardId:string):Promise<{version:number;guidance:string}> {
  return jsonRequest("learn applet", "/learn-applet?board_id="+encodeURIComponent(boardId))
}

export type JazzDocumentInput = {
  id: string; expected_version: number; request_id: string; title: string; markdown: string; pages: number;
  x?: number; y?: number; parent_id?: string | null;
}
export type JazzDocumentReceipt = {
  id: string; version: number; updatedBy: string; documentVersion: number; chunkCount: number;
  pages: number; receiptId: string; replayed: boolean;
}
export function writeJazzDocument(boardId: string, input: JazzDocumentInput): Promise<JazzDocumentReceipt> {
  return jsonRequest("write document", "/write-document", {method:"POST",data:{board_id:boardId,...input}})
}
export function searchJazzDocuments(boardId: string, query: string): Promise<{results:{
  chunkId:string; docId:string; docTitle:string; text:string; documentVersion:number; entityVersion:number
}[]}> {
  return jsonRequest("search documents", "/doc-search", {method:"POST",data:{board_id:boardId,query}})
}


/** Typed formatting preserves unrelated committed entity fields. */
export function formatJazzCanvasEntity(boardId:string,input:Record<string,unknown>){
  return jsonRequest("format entity","/format",{method:"POST",data:{board_id:boardId,...input}})
}


/** Native board context and external list_boards use the same authorized descriptor. */
export async function describeJazzBoard(boardId:string):Promise<{board_id:string;title:string}>{
  const result=await jsonRequest<{board_id:string;title:string}>("board context","/board-context?board_id="+encodeURIComponent(boardId))
  if(result.board_id!==boardId||typeof result.title!=="string")throw new Error("Jazz board context mismatch")
  return result
}
