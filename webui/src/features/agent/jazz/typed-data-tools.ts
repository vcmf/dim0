import { z } from "zod"
import { userDeclined } from "../engine/tool-result"
import { defineTool, type Tool } from "../engine/types"
import { request, readRecipient, ViewError, nativeCatalogReadOnly, type Recipient } from "@/features/board/data/saved-view-api"
import { addRow, createTable, patchRow } from "@/features/board/data/catalog-api"

const capabilitySchema = z.object({
  tableCreate: z.boolean(),
  rowCreate: z.boolean(),
  patchMode: z.enum(["none", "qa", "primary"]),
  sharedView: z.boolean(),
  profile: z.enum(["disabled", "qa-typed", "persistent-text"]),
})
export type TypedDataCapabilities = z.infer<typeof capabilitySchema>
export const disabledTypedData: TypedDataCapabilities = { tableCreate: false, rowCreate: false, patchMode: "none", sharedView: false, profile: "disabled" }
const uuid = z.string().uuid()
const revision = z.number().int().positive()
const requestId = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)
const viewInput = z.object({
  dataset_id: uuid, view_id: uuid, page_size: z.number().int().min(1).max(20),
  cursor: z.string().max(20000).optional(), record_id: uuid.optional(),
  requested_field_ids: z.array(uuid).min(1).max(20).optional(),
  requested_sort_field_id: uuid.optional(), requested_filter_field_id: uuid.optional(),
}).strict()

export async function discoverTypedData(boardId: string): Promise<TypedDataCapabilities> {
  const result = capabilitySchema.parse(await request("assistant-capabilities?" + new URLSearchParams({ board_id: boardId }).toString(), AbortSignal.timeout(10000)))
  return nativeCatalogReadOnly ? { ...result, tableCreate: false, rowCreate: false, patchMode: "none" } : result
}

/** Credentials are supplied by a dedicated UI, never by tool arguments or LLM history. */
export function parseAssistantViewLink(link: string, boardId: string): Recipient | undefined {
  try {
    const url = new URL(link.trim(), location.origin)
    if (url.origin !== location.origin) return undefined
    const ref = readRecipient(url.href)
    return ref?.boardId === boardId ? ref : undefined
  } catch { return undefined }
}

async function typedResult(action: () => Promise<unknown>) {
  try { return await action() }
  catch (error) {
    // All typed endpoint diagnostics are fixed codes. No URL/credential echoes.
    if (error instanceof ViewError) return { error: /^[A-Z0-9_]{1,100}$/.test(error.code) ? error.code : "TYPED_DATA_REQUEST_FAILED", status: error.status }
    throw error
  }
}

/** Native table creation, CAS patch and shared view query use the existing server routes.
 * The profile and member checks are authoritative on each request; discovery does
 * not grant permissions. Persistent editing retains its one-primary-text guard.
 */
export function jazzTypedDataTools(boardId: string, capabilities: TypedDataCapabilities, writable: boolean,
  checkScope: () => void, credential?: Recipient): Tool[] {
  const tools: Tool[] = []
  if (capabilities.sharedView) tools.push(defineTool({
    name: "read_typed_view",
    description: "Read a filtered saved view using the separately supplied shared-view link. Supply its dataset and view IDs, page size and optional cursor or record ID. Never ask for a share token in chat. Cursors are channel-specific.",
    parameters: viewInput,
    run: async input => {
      checkScope()
      if (!credential || credential.boardId !== boardId || credential.datasetId !== input.dataset_id || credential.viewId !== input.view_id)
        return { error: "VIEW_CREDENTIAL_REQUIRED" }
      return typedResult(() => request("views/query", AbortSignal.timeout(20000), { board_id: boardId, ...input, share_token: credential.shareToken }))
    },
  }))
  if (!writable) return tools
  if (capabilities.tableCreate) tools.push(defineTool({
    name: "create_table",
    description: "Create a primary-text table and its default grid. Current Owner only, explicit user approval per request. A stable request_id replays the original IDs.",
    parameters: z.object({ request_id: requestId, name: z.string().min(1).max(80),
      primary_field_name: z.string().min(1).max(80), default_view_name: z.string().min(1).max(80) }).strict(),
    run: async (input, ctx) => {
      checkScope()
      if (!ctx.confirmTool || await ctx.confirmTool({ name: "create_table", args: input }) === "deny") return userDeclined("create_table")
      checkScope()
      return typedResult(async () => ({ operation: "dataset.create.v1", ...await createTable({ board_id: boardId, ...input }, AbortSignal.timeout(20000)) }))
    },
  }))
  if (capabilities.rowCreate && capabilities.profile === "qa-typed") tools.push(defineTool({
    name: "add_text_row",
    description: "Add a row to an existing single-primary-text table as Owner. Supply dataset_id, field_id, schema_version, value and stable request_id; identical retries return the same record ID.",
    parameters: z.object({ dataset_id: uuid, field_id: uuid, schema_version: revision, request_id: requestId, value: z.string().max(2000) }).strict(),
    run: async input => {
      checkScope()
      return typedResult(() => addRow({ board_id: boardId, ...input }, AbortSignal.timeout(20000)))
    },
  }))
  if (capabilities.patchMode !== "none") tools.push(defineTool({
    name: "patch_typed_record",
    description: capabilities.patchMode === "primary"
      ? "Versioned update to exactly one primary text field of a single-text table. Supply schema_version, expected_version, stable request_id and set (one field UUID to text)."
      : "Versioned update to one writable typed text field. Computed cells derive on the server. Supply schema_version, expected_version, stable request_id and set (one field UUID to text).",
    parameters: z.object({ dataset_id: uuid, record_id: uuid, schema_version: revision, expected_version: revision,
      request_id: requestId, set: z.record(uuid, z.string().max(2000)).refine(v => Object.keys(v).length === 1, "Exactly one text field") }).strict(),
    run: async input => {
      checkScope()
      if (capabilities.patchMode === "primary") {
        const [field_id, value] = Object.entries(input.set)[0]
        return typedResult(() => patchRow({ board_id: boardId, dataset_id: input.dataset_id, record_id: input.record_id,
          schema_version: input.schema_version, expected_version: input.expected_version, request_id: input.request_id, field_id, value }, AbortSignal.timeout(20000)))
      }
      return typedResult(() => request("patch", AbortSignal.timeout(20000), { board_id: boardId, ...input }))
    },
  }))
  return tools
}
