import {createCanvasArtifact,writeArtifactInput} from "./canvas-artifact.ts";
import {describeCanvasBoard} from "./canvas-entity-service.ts";
import {formatCanvasEntity,formatCanvasInput,canvasFormatIdentity} from "./canvas-format.ts";
import {writeCanvasDocument,writeDocumentInput,searchCanvasDocuments,docSearchInput,canvasDocumentIdentity} from "./canvas-document.ts";
import { CanvasAppletInvalid } from "./canvas-applet-source.ts";
import { learnCanvasDiagram, learnCanvasApplet } from "./canvas-authoring-guide.ts";
import { arrangeCanvasNotes, arrangeNotesInput, canvasArrangeIdentity } from "./canvas-layout.ts";
import { createAnswerDiagram, createAnswerDiagramInput, canvasAnswerDiagramIdentity, CanvasDiagramCanceled } from "./canvas-answer-diagram.ts";
import { searchCanvasNotes, searchInput } from "./canvas-note-search.ts";
import { createTypedCanvasNote, writeNoteInput, createCanvasFolder, createFolderInput } from "./canvas-note-create.ts";
import { navigateCanvasFolder, navigateFolderInput } from "./canvas-folder-navigation.ts";
import { moveCanvasEntities, moveCanvasInput, canvasReparentIdentity } from "./canvas-reparent.ts";
import { createCanvasLink, createLinkInput } from "./canvas-link-create.ts";
import { groupCanvasEntities, groupCanvasInput, canvasGroupIdentity } from "./canvas-group.ts";
import type { IncomingMessage, ServerResponse } from "node:http";
import { AsyncLocalStorage } from "node:async_hooks";
import { access, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { requireMcpAuth } from "@better-auth/mcp";
import { Effect } from "effect";
import { z } from "zod";
import { PersistedWriteRejectedError, type Db } from "jazz-tools";
import { app } from "@patchboard/jazz-schema";
import {
  createMcpNote, DemoBoardMissing, PrivatePermissionDenied,
  readBoard, RequestIdConflict, requirePrivateBoardAccess,
} from "./board-service.ts";
import { auth } from "./private-auth/auth.ts";
import {
  canvasEntityIdPattern, listCanvasEntityPage, getCanvasEntity, createCanvasEntity,
  updateCanvasEntity, deleteCanvasEntity,
  CanvasPermissionDenied, CanvasConflict, CanvasInvalid, CanvasHierarchyConflict, type CanvasPayload,
} from "./canvas-entity-service.ts";
import { getSharedAppletState, saveSharedAppletState } from "./applet-state-service.ts";
import { patchCanvasMarkdown, canvasFieldPatchSchema, canvasPatchOperationIdentity, CanvasPatchRequestConflict, CanvasPatchCommitUnknown } from "./canvas-versioned-patch.ts";
import {createTextTable,textTableOperationIdentity,addTextRow,textRowOperationIdentity,TypedCatalogLimit,
  TypedCatalogInvalid,TypedCatalogConflict,TypedCatalogCommitUnknown
} from "./typed-catalog.ts";
import {qaHttpsCatalogProfile,qaHttpsCatalogBoardAllowed} from "./qa-https-catalog-profile.ts";
import {persistentMcpTableCreateEnabled} from "./persistent-text-catalog.ts";
import {typedRecordQaEnabled} from "./typed-record-qa-gate.ts";
import {
  querySavedTypedView,TypedViewAccessDenied,TypedViewUnsupported,
  TypedViewCursorChanged,TypedViewNotFound
} from "./typed-shared-view.ts";
import {
  patchTypedRecord,typedRecordOperationIdentity,TypedRecordPermissionDenied,TypedRecordGuardDenied,
  TypedRecordFieldInvalid,TypedRecordSchemaConflict,TypedRecordVersionConflict,
  TypedRecordRequestConflict,TypedRecordCommitUnknown
} from "./typed-record-patch.ts";
import { privateAuthConfig } from "./private-auth/config.ts";
import { privateAuthDatabase } from "./private-auth/db.ts";
import { requireConsentBoundBoardGrant, hasExplicitTableCreateConsent, type VerifiedBoardGrant } from "./private-auth/grants.ts";
import {
  admitVerifiedMcpGrant, authorizeProtectedMcpInvocation,
  type GrantAdmission, type AdmittedScope,
} from "./account-adapters/grant-admission.ts";
import {
  beginProtectedMcpWriteLease, runReservedMcpWrite,
  type ProtectedMcpWriteLease, type McpLeaseOperation,
} from "./account-adapters/grant-write-drain.ts";

const boardId = z.string().uuid();
const scopes = ["board:read", "board:write"] as const;
const resource = () => privateAuthConfig().origin + "/patchboard-private-mcp";
const errorText = (message: string) => ({
  isError: true as const,
  content: [{ type: "text" as const, text: message }],
});
class CanvasPatchAdmissionRevoked extends Error {}
const output = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
});

/** Protocol tools deliberately share backend Jazz commands with the browser API. */
async function executePrivateMcp(
  request: IncomingMessage,
  response: ServerResponse,
  db: Db,
  actorId: string,
  actorName: string,
  grantedScopes: ReadonlySet<string>,
  grant: VerifiedBoardGrant,
  admission: GrantAdmission,
  readShutdown?: AbortSignal,
) {
  // The transport can dispatch multiple/delayed callbacks for one HTTP
  // request. Guard EACH callback with the immutable server-minted SQL receipt.
  // It is never accepted from caller parameters or exposed in tool results.
  const writeContext=new AsyncLocalStorage<ProtectedMcpWriteLease>();
  const admitted = (scope: AdmittedScope) =>
    authorizeProtectedMcpInvocation(privateAuthDatabase(),admission,grant,scope,
      Date.now(),scope!=="board:read" ? writeContext.getStore()?.id : undefined);
  /** Check again at Jazz write submission, not just transport/callback dispatch. */
  const beforeWriteSubmit = () => {
    if (!admitted("board:write")) throw new CanvasPatchAdmissionRevoked();
  };
  const tableCreateConsented=()=>(typedRecordQaEnabled()||qaHttpsCatalogBoardAllowed(grant.boardId)||persistentMcpTableCreateEnabled())&&grantedScopes.has("board:write")&&
    grantedScopes.has("table:create")&&hasExplicitTableCreateConsent(grant);
  const beforeTableCreateSubmit=()=>{
    if(!tableCreateConsented()||!admitted("board:write")||!admitted("table:create"))
      throw new CanvasPatchAdmissionRevoked();
  };
  /** Server-only deterministic pause; only disposable localhost CI can enable. */
  const qaPause=async(phase:"admitted"|"leased",requestId?:string)=>{
    const config=privateAuthConfig();
    if(process.env.PATCHBOARD_ACC051_INFLIGHT_QA!=="1" ||
      process.env.PATCHBOARD_OAUTH_CI_RESTART!=="1" ||
      process.env.PATCHBOARD_PRIVATE_DEV!=="1" ||
      !config.root.startsWith(join(tmpdir(),"patchboard-private-ci-")) ||
      !["localhost","127.0.0.1"].includes(new URL(config.origin).hostname) ||
      !requestId || !new RegExp("^qa_inflight_"+phase+"_[a-f0-9]{32}$").test(requestId))return;
    const dir=join(config.root,"acc051-write-pauses");
    await mkdir(dir,{recursive:true,mode:0o700});
    const marker=join(dir,phase+"-"+requestId+".ready");
    const resume=join(dir,phase+"-"+requestId+".resume");
    await writeFile(marker,"ready",{mode:0o600});
    for(let n=0;n<2400;n++){
      try {await access(resume);return;}catch{}
      await new Promise(resolve=>setTimeout(resolve,25));
    }
    throw new Error("ACC051_QA_PAUSE_EXPIRED");
  };
  /** Every write tool reserves a durable SQL drain lease before Jazz work. */
  const withWriteLease=async<T>(action:()=>Promise<T>,requestId?:string,
    operation?:McpLeaseOperation):Promise<T|ReturnType<typeof errorText>>=>{
    await qaPause("admitted",requestId);
    const lease=beginProtectedMcpWriteLease(privateAuthDatabase(),admission,grant,operation);
    if(!lease)return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    return writeContext.run(lease,()=>runReservedMcpWrite(privateAuthDatabase(),lease,async()=>{
      await qaPause("leased",requestId);
      return action();
    }));
  };
  const canRead = () => grantedScopes.has("board:read");
  const canWrite = () => grantedScopes.has("board:write");
  const mcpServer = new McpServer({ name: "patchboard-private", version: "0.1.0" });
  const transport = new StreamableHTTPServerTransport({});

  if (canRead()) mcpServer.registerTool("list_boards", {
    description: "List the single board approved in this OAuth grant.",
    annotations: { readOnlyHint: true },
    inputSchema: {},
  }, async () => {
    if (!admitted("board:read")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (!canRead()) return errorText("INSUFFICIENT_SCOPE: board:read required");
    try {
      return output({boards:[await describeCanvasBoard(db,grant.boardId,actorId)],truncated:false});
    } catch { return errorText("BOARD_ACCESS_DENIED"); }
  });

  if (canRead()) mcpServer.registerTool("read_board", {
    description: "Read up to 50 notes on a private board; requires board:read and current board membership.",
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ board_id: boardId }).strict(),
  }, async ({ board_id }) => {
    if (!admitted("board:read")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (!canRead()) return errorText("INSUFFICIENT_SCOPE: board:read required");
    try {
      if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
      await requirePrivateBoardAccess(db, grant.boardId, actorId);
      return output(await Effect.runPromise(readBoard(db, grant.boardId)));
    } catch (error) {
      return errorText(error instanceof PrivatePermissionDenied
        ? "BOARD_ACCESS_DENIED"
        : error instanceof DemoBoardMissing ? "BOARD_UNAVAILABLE" : "READ_FAILED");
    }
  });

  // A view bearer token only restricts the existing, separately verified
  // board:read OAuth scope. It never creates an OAuth or board membership.
  if(typedRecordQaEnabled() && canRead())mcpServer.registerTool(
    "read_typed_view",{
      description:"QA only: server-filtered saved typed view. Requires live board:read OAuth grant AND separate revocable view share.",
      annotations:{readOnlyHint:true},
      inputSchema:z.object({
        board_id:boardId,dataset_id:boardId,view_id:boardId,
        share_token:z.string().min(1).max(80),
        page_size:z.number().int().min(1).max(20),
        cursor:z.string().max(20000).optional(),
        record_id:boardId.optional(),
        requested_field_ids:z.array(boardId).min(1).max(20).optional(),
        requested_sort_field_id:boardId.optional(),
        requested_filter_field_id:boardId.optional(),
      }).strict()
    },async args=>{
      if(!admitted("board:read"))return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
      if(args.board_id!==grant.boardId)return errorText("BOARD_ACCESS_DENIED");
      try{
        const result=await querySavedTypedView(db,privateAuthDatabase(),{
          boardId:args.board_id,datasetId:args.dataset_id,viewId:args.view_id,
          shareToken:args.share_token,verifiedSubjectId:grant.userId,
          channel:"mcp",pageSize:args.page_size,cursor:args.cursor,
          recordId:args.record_id,requestedFieldIds:args.requested_field_ids,
          requestedSortFieldId:args.requested_sort_field_id,
          requestedFilterFieldId:args.requested_filter_field_id
        });
        if(!admitted("board:read"))return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
        return output(result);
      }catch(error){
        return errorText(error instanceof TypedViewAccessDenied
          ? "VIEW_ACCESS_DENIED"
          : error instanceof TypedViewCursorChanged
          ? "VIEW_CURSOR_REQUIRES_FRESH_QUERY"
          : error instanceof TypedViewNotFound
          ? "RECORD_NOT_IN_VIEW"
          : error instanceof TypedViewUnsupported
          ? error.code:"VIEW_QUERY_FAILED");
      }
    });

  // Discovery is scoped to the verified live grant AND current native Owner.
  // Cached calls are registered anew per HTTP request, and the shared command
  // rechecks Owner inside its serializable transaction before replay/mutation.
  if(tableCreateConsented()&&admitted("board:write")&&admitted("table:create")&&
    (await db.one(app.boards.where({id:grant.boardId})))?.ownerId===actorId)
    mcpServer.registerTool("call-api-write",{
      description:"Allowlisted dataset.create.v1. Create one primary-text table and default grid. Requires explicit table:create and board:write consent and current Owner. Stable request_id replays original IDs.",
      annotations:{readOnlyHint:false,destructiveHint:false},
      inputSchema:z.object({
        operation:z.literal("dataset.create.v1"),
        input:z.object({
          board_id:boardId,request_id:z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
          name:z.string().min(1).max(80),primary_field_name:z.string().min(1).max(80),
          default_view_name:z.string().min(1).max(80)
        }).strict()
      }).strict()
    },async({input})=>{
      if(!tableCreateConsented()||!admitted("table:create")||!admitted("board:write"))
        return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
      if(input.board_id!==grant.boardId)return errorText("BOARD_ACCESS_DENIED");
      const command={boardId:grant.boardId,actorId,requestId:input.request_id,
        name:input.name,primaryFieldName:input.primary_field_name,defaultViewName:input.default_view_name};
      let identity:ReturnType<typeof textTableOperationIdentity>;
      try{identity=textTableOperationIdentity(command);}
      catch(error){return errorText(error instanceof TypedCatalogInvalid?"CATALOG_INVALID_DEFINITION":"CATALOG_OUTCOME_UNKNOWN");}
      return withWriteLease(async()=>{
        try{
          const result=await createTextTable(db,command,{beforeWriteSubmit:beforeTableCreateSubmit});
          return output({operation:"dataset.create.v1",...result});
        }catch(error){
          return errorText(error instanceof CanvasPatchAdmissionRevoked?"GRANT_ADMISSION_EXPIRED_OR_INVALID":
            error instanceof TypedRecordPermissionDenied?"BOARD_ACCESS_DENIED":
            error instanceof TypedCatalogInvalid?"CATALOG_INVALID_DEFINITION":
            error instanceof TypedCatalogConflict?"CATALOG_REQUEST_ID_CONFLICT":
            error instanceof TypedCatalogCommitUnknown?"CATALOG_COMMIT_OUTCOME_UNKNOWN: retry same request_id":
            "CATALOG_OUTCOME_UNKNOWN: retain lease and reconcile");
        }
      },input.request_id,{tool:"call-api-write",identity});
    });

  if (canWrite()) mcpServer.registerTool("create_note", {
    description: "Create a note in a private board. Requires board:write and current editor/owner permission; a stable request_id makes retries idempotent.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: z.object({
      board_id: boardId,
      text: z.string().trim().min(1).max(2000),
      request_id: z.string().trim().min(1).max(128),
    }).strict(),
  }, async ({ board_id, text, request_id }) => withWriteLease(async()=>{
    if (!admitted("board:write")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (!canWrite()) return errorText("INSUFFICIENT_SCOPE: board:write required");
    try {
      if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
      return output(await Effect.runPromise(createMcpNote(db, {
        boardId: grant.boardId, text, requestId: request_id,
        actorId, authorName: actorName,
      }, beforeWriteSubmit)));
    } catch (error) {
      return errorText(error instanceof CanvasPatchAdmissionRevoked
        ? "GRANT_ADMISSION_EXPIRED_OR_INVALID"
        : error instanceof PrivatePermissionDenied
        ? "BOARD_WRITE_DENIED"
        : error instanceof DemoBoardMissing ? "BOARD_UNAVAILABLE"
        : error instanceof RequestIdConflict ? "REQUEST_ID_CONFLICT"
        : error instanceof PersistedWriteRejectedError ? "WRITE_REJECTED"
        : "WRITE_FAILED: Check read_board before retrying");
    }
  },request_id,{tool:"create_note"}));

  // Dim0 JSON entities remain in Jazz; every tool is scoped to this OAuth grant.
  const canvasFailure = (error: unknown) => errorText(
    error instanceof CanvasPatchAdmissionRevoked ? "GRANT_ADMISSION_EXPIRED_OR_INVALID"
      : error instanceof CanvasDiagramCanceled ? "DIAGRAM_REQUEST_CANCELED"
      : error instanceof CanvasPatchRequestConflict ? "REQUEST_ID_CONFLICT"
      : error instanceof CanvasPatchCommitUnknown ? "COMMIT_OUTCOME_UNKNOWN: retry same request_id"
      : error instanceof CanvasPermissionDenied ? "BOARD_ACCESS_DENIED"
      : error instanceof CanvasHierarchyConflict ? error.code
      : error instanceof CanvasConflict ? "VERSION_CONFLICT"
      : error instanceof CanvasAppletInvalid ? "APPLET_SOURCE_INVALID: "+error.message
      : error instanceof CanvasInvalid ? "INVALID_ENTITY"
      : error instanceof PersistedWriteRejectedError ? "WRITE_REJECTED"
      : "CANVAS_OPERATION_FAILED",
  );
  // Values reached this handler as JSON over HTTP; Zod 3 lacks z.json().
  const canvasEntity = z.record(z.string(), z.unknown()).transform((value): CanvasPayload => value as CanvasPayload);
  const canvasId = z.string().regex(canvasEntityIdPattern);

  if(canRead())mcpServer.registerTool("doc_search",{
    description:"Search committed document text on the authorized board. Returns ranked passages with document title, document ID, chunk ID and content/entity versions for citations.",
    annotations:{readOnlyHint:true},
    inputSchema:docSearchInput.extend({board_id:boardId}),
  },async({board_id,...input})=>{
    if(!admitted("board:read"))return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if(board_id!==grant.boardId)return errorText("BOARD_ACCESS_DENIED");
    try{return output(await searchCanvasDocuments(db,board_id,actorId,input));}
    catch(error){return canvasFailure(error);}
  });

  if(canWrite())mcpServer.registerTool("write_document",{
    description:"Create a document from already extracted Markdown (no PDF OCR), or replace an existing document's text atomically. Supply caller ID, title, pages, stable request_id; expected_version=0 and x/y for creation, current entity version and no position/parent fields for replacement. Returns entity and document content versions. Use doc_search for citation readback.",
    annotations:{readOnlyHint:false,destructiveHint:true},
    inputSchema:writeDocumentInput.extend({board_id:boardId}),
  },async({board_id,...input})=>withWriteLease(async()=>{
    if(!admitted("board:write"))return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if(board_id!==grant.boardId)return errorText("BOARD_ACCESS_DENIED");
    try{return output(await writeCanvasDocument(db,board_id,actorId,input,{beforeWriteSubmit}));}
    catch(error){return canvasFailure(error);}
  },input.request_id,{tool:"write_document",...(board_id===grant.boardId?{identity:canvasDocumentIdentity(board_id,actorId,input)}:{})}));

  if (canRead()) mcpServer.registerTool("learn_generate_applet", {
    description: "Load the native declarative applet grammar, examples and Jazz-specific authoring contract.",
    annotations: { readOnlyHint: true },
    inputSchema: z.object({board_id:boardId}).strict(),
  }, async ({board_id}) => {
    if (!admitted("board:read")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try { return output(await learnCanvasApplet(db,board_id,actorId)); }
    catch (error) { return canvasFailure(error); }
  });

  if (canRead()) mcpServer.registerTool("learn_generate_diagram", {
    description: "Load shared native diagram authoring guidance for linked notes, shapes, connections and layout.",
    annotations: { readOnlyHint: true },
    inputSchema: z.object({board_id:boardId}).strict(),
  }, async ({board_id}) => {
    if (!admitted("board:read")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try { return output(await learnCanvasDiagram(db,board_id,actorId)); }
    catch (error) { return canvasFailure(error); }
  });

  if (canRead()) mcpServer.registerTool("navigate", {
    description: "Inspect root or a folder UUID, or use up with explicit current_folder. Returns folder_id, breadcrumb and direct committed children. Supply the returned folder_id in later writes; no global cursor.",
    annotations: { readOnlyHint: true },
    inputSchema: navigateFolderInput.extend({ board_id: boardId }),
  }, async ({ board_id, ...input }) => {
    if (!admitted("board:read")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try { return output(await navigateCanvasFolder(db, board_id, actorId, input)); }
    catch (error) { return canvasFailure(error); }
  });

  if (canRead()) mcpServer.registerTool("search_notes", {
    description: "Search note title, body or ID across folders. Continue with next_offset, even after an empty page, until null. Concurrent insertions/deletions can shift pages.",
    annotations: { readOnlyHint: true },
    inputSchema: searchInput,
  }, async input => {
    if (!admitted("board:read")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (input.board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try { return output(await searchCanvasNotes(db, actorId, input)); }
    catch (error) { return canvasFailure(error); }
  });

  if (canRead()) mcpServer.registerTool("list_canvas_entities", {
    description: "List authorized board entities in stable ID order. Continue with next_offset until null; concurrent writes can shift pages. Default 100, maximum 500 per page.",
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ board_id: boardId, offset: z.number().int().nonnegative().safe().optional(), limit: z.number().int().min(1).max(500).optional() }).strict(),
  }, async ({ board_id, offset, limit }) => {
    if (!admitted("board:read")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try {
      return output(await listCanvasEntityPage(db, grant.boardId, actorId, offset, limit));
    } catch (error) { return canvasFailure(error); }
  });

  if (canRead()) mcpServer.registerTool("get_canvas_entity", {
    description: "Read one Dim0 node or link by its UUID from the authorized board.",
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ board_id: boardId, entity_id: canvasId }).strict(),
  }, async ({ board_id, entity_id }) => {
    if (!admitted("board:read")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try {
      return output(await getCanvasEntity(db, board_id, actorId, entity_id));
    } catch (error) { return canvasFailure(error); }
  });

  if (canWrite()) mcpServer.registerTool("move_canvas_entities", {
    description: "Atomically move 1-100 versioned canvas entities to a folder or root (null). Include connected endpoints and their links together. Move folder roots without selecting descendants. Reuse request_id only for identical retries.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: moveCanvasInput.extend({ board_id: boardId }),
  }, async ({ board_id, ...input }) => withWriteLease(async () => {
    if (!admitted("board:write")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try { return output(await moveCanvasEntities(db, board_id, actorId, input, { beforeWriteSubmit })); }
    catch (error) { return canvasFailure(error); }
  }, input.request_id, { tool: "move_canvas_entities",
    ...(board_id === grant.boardId ? { identity: canvasReparentIdentity(board_id, actorId, input) } : {}),
  }));

  if(canWrite())mcpServer.registerTool("format_canvas_entity",{
    description:"Versioned node position, size, z-index, pinning, slide name and visual style; or connector label, visual style and same-folder endpoints. Preserves unrelated payload, group, content and runtime state. Read the current entity first; supply stable request_id. Use endpoints for node centers or connector_anchors for free points/local offsets/control point; image_reference replaces an image reference, ink_stroke replaces normalized ink geometry.",
    annotations:{readOnlyHint:false,destructiveHint:false},
    inputSchema:formatCanvasInput.extend({board_id:boardId}),
  },async({board_id,...input})=>withWriteLease(async()=>{
    if(!admitted("board:write"))return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if(board_id!==grant.boardId)return errorText("BOARD_ACCESS_DENIED");
    try{return output(await formatCanvasEntity(db,board_id,actorId,input,{beforeWriteSubmit}));}
    catch(error){return canvasFailure(error);}
  },input.request_id,{tool:"format_canvas_entity",...(board_id===grant.boardId?{identity:canvasFormatIdentity(board_id,actorId,input)}:{})}));

  if(canWrite())mcpServer.registerTool("create_answer_diagram",{
    description:"Atomically create 2-12 rectangle nodes and 1-30 links with automatic below-content layout. Supply a Mapify rooted tree or Schemify connected graph, stable caller UUIDs, explicit parent_id (folder or null for root) and request_id. Reuse the identical command on uncertain outcomes; a confirmed receipt returns original IDs. Changed input conflicts; a canceled request cannot commit. No model invocation.",
    annotations:{readOnlyHint:false,destructiveHint:false,idempotentHint:true},
    inputSchema:createAnswerDiagramInput.extend({board_id:boardId}),
  },async({board_id,...input})=>withWriteLease(async()=>{
    if(!admitted("board:write"))return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if(board_id!==grant.boardId)return errorText("BOARD_ACCESS_DENIED");
    try{return output(await createAnswerDiagram(db,board_id,actorId,input,{beforeWriteSubmit}));}
    catch(error){return canvasFailure(error);}
  },input.request_id,{tool:"create_answer_diagram",...(board_id===grant.boardId?{identity:canvasAnswerDiagramIdentity(board_id,actorId,input)}:{})}));

  if (canWrite()) mcpServer.registerTool("arrange_notes", {
    description: "Arrange 2-60 selected versioned nodes in one folder using the shared Dagre/mind-map layout. Set preview=true to inspect bounds without writing; commit with a stable request_id and expected versions. Direction auto, LR, RL, TB or BT. Optional placement below_content puts the cluster below other nodes in the folder.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: arrangeNotesInput.extend({ board_id: boardId }),
  }, async ({ board_id, ...input }) => withWriteLease(async () => {
    if (!admitted("board:write")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try { return output(await arrangeCanvasNotes(db, board_id, actorId, input, { beforeWriteSubmit })); }
    catch (error) { return canvasFailure(error); }
  }, input.request_id, { tool: "arrange_notes",
    ...(board_id === grant.boardId && !input.preview ? { identity: canvasArrangeIdentity(board_id, actorId, input) } : {}),
  }));

  if (canWrite()) mcpServer.registerTool("group_canvas_entities", {
    description: "Atomically group or ungroup selected versioned nodes/links in one folder. Supply a group ID, mode group (at least two targets) or ungroup, and stable request_id. Preserves other memberships and geometry; grouping is not a folder move.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: groupCanvasInput.extend({ board_id: boardId }),
  }, async ({ board_id, ...input }) => withWriteLease(async () => {
    if (!admitted("board:write")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try { return output(await groupCanvasEntities(db, board_id, actorId, input, { beforeWriteSubmit })); }
    catch (error) { return canvasFailure(error); }
  }, input.request_id, { tool: "group_canvas_entities",
    ...(board_id === grant.boardId ? { identity: canvasGroupIdentity(board_id, actorId, input) } : {}),
  }));

  if(canWrite())mcpServer.registerTool("write_canvas_artifact",{
    description:"Create an image reference or pressure-aware ink node with a fresh UUID, title and optional parent folder. Use approved HTTPS or small raster data URL; no upload or server fetch. Ink accepts world samples and stroke size. Read the UUID before retrying an uncertain creation.",
    annotations:{readOnlyHint:false,destructiveHint:false},
    inputSchema:writeArtifactInput.extend({board_id:boardId}),
  },async({board_id,...input})=>withWriteLease(async()=>{
    if(!admitted("board:write"))return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if(board_id!==grant.boardId)return errorText("BOARD_ACCESS_DENIED");
    try{return output(await createCanvasArtifact(db,board_id,actorId,input,{beforeWriteSubmit}));}
    catch(error){return canvasFailure(error);}
  },undefined,{tool:"write_canvas_artifact"}));

  if (canWrite()) mcpServer.registerTool("link_notes", {
    description: "Create a versioned connector using two same-folder node IDs or explicit anchors (free world points or node-local offsets), optional control_point and parent_id for free connectors. Use a fresh caller-chosen UUID; after an uncertain result read that ID before retrying. Optional label, path style and arrowheads.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: createLinkInput.extend({ board_id: boardId }),
  }, async ({ board_id, ...input }) => withWriteLease(async () => {
    if (!admitted("board:write")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try { return output(await createCanvasLink(db, board_id, actorId, input,{beforeWriteSubmit})); }
    catch (error) { return canvasFailure(error); }
  }, undefined, { tool: "link_notes" }));

  if (canWrite()) mcpServer.registerTool("create_folder", {
    description: "Create a navigable folder with a fresh UUID, title and coordinates. Optional parent_id selects its parent folder; omit for root. Existing depth and per-layer limits apply.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: createFolderInput.extend({ board_id: boardId }),
  }, async ({ board_id, ...input }) => withWriteLease(async () => {
    if (!admitted("board:write")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try { return output(await createCanvasFolder(db, board_id, actorId, input)); }
    catch (error) { return canvasFailure(error); }
  }, undefined, { tool: "create_folder" }));

  if (canWrite()) mcpServer.registerTool("write_note", {
    description: "Create an ordinary Markdown note, presentation frame (note_type=slide), or compiler-validated applet (note_type=applet; markdown contains JSX) with canonical type, title, body and position. Optional parent_id selects an existing folder; omit for root. Use a fresh UUID; after an uncertain result read that ID before retrying.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: writeNoteInput.extend({ board_id: boardId }),
  }, async ({ board_id, ...input }) => withWriteLease(async () => {
    if (!admitted("board:write")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try {
      return output(await createTypedCanvasNote(db, board_id, actorId, input));
    } catch (error) { return canvasFailure(error); }
  }, undefined, { tool: "write_note" }));

  if (canWrite()) mcpServer.registerTool("create_canvas_entity", {
    description: "Create a Dim0 note/document/applet/folder or link. JSON must include UUID id and graphUid equal to the OAuth-granted board.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: z.object({
      board_id: boardId, kind: z.enum(["node", "link"]), payload: canvasEntity,
    }).strict(),
  }, async ({ board_id, kind, payload }) => withWriteLease(async()=>{
    if (!admitted("board:write")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try {
      const entity = await createCanvasEntity(db, { boardId: board_id, actorId, kind, payload });
      return output({ id: entity.id, board_id, version: entity.version });
    } catch (error) { return canvasFailure(error); }
  },undefined,{tool:"create_canvas_entity"}));

  if (canWrite()) mcpServer.registerTool("update_canvas_entity", {
    description: "Replace a Dim0 node/link payload with a version check; always read first. Parent changes must use move_canvas_entities; folder type cannot be converted.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: z.object({
      board_id: boardId, entity_id: canvasId,
      expected_version: z.number().int().positive(), payload: canvasEntity,
    }).strict(),
  }, async ({ board_id, entity_id, expected_version, payload }) => withWriteLease(async()=>{
    if (!admitted("board:write")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try {
      const entity = await updateCanvasEntity(db, {
        boardId: board_id, actorId, id: entity_id,
        expectedVersion: expected_version, payload,
      });
      return output({ id: entity.id, board_id, version: entity.version });
    } catch (error) { return canvasFailure(error); }
  },undefined,{tool:"update_canvas_entity"}));

  if (canWrite()) mcpServer.registerTool("patch_canvas_entity", {
    description:"Patch exactly one note field: label_markdown (title), content_markdown (ordinary markdown body), or applet_source (validated JSX for applets only). Use version CAS and a stable request_id; Jazz commits the entity, receipt and event once.",
    annotations:{readOnlyHint:false,destructiveHint:false},
    inputSchema:z.object({
      board_id:boardId,entity_id:canvasId,
      expected_version:z.number().int().positive(),
      request_id:z.string().trim().min(1).max(128),
      field_patch:canvasFieldPatchSchema
    }).strict(),
  },async ({board_id,entity_id,expected_version,request_id,field_patch})=> withWriteLease(async()=>{
    if(!admitted("board:write"))return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if(!canWrite())return errorText("INSUFFICIENT_SCOPE: board:write required");
    if(board_id!==grant.boardId)return errorText("BOARD_ACCESS_DENIED");
    try {
      const updated=await patchCanvasMarkdown(db,{
        boardId:board_id,actorId,id:entity_id,
        expectedVersion:expected_version,requestId:request_id,patch:field_patch,
      },{beforeWriteSubmit});
      return output(updated);
    } catch(error){return canvasFailure(error);}
  },request_id,{
    tool:"patch_canvas_entity",
    // An out-of-grant board is rejected by the callback with the existing
    // BOARD_ACCESS_DENIED contract. It cannot mint another board's SQL identity.
    ...(board_id===grant.boardId && Number.isSafeInteger(expected_version) && /^[A-Za-z0-9_-]{1,128}$/.test(request_id) ? {identity:canvasPatchOperationIdentity({
      boardId:board_id,actorId,id:entity_id,expectedVersion:expected_version,
      requestId:request_id,patch:field_patch,
    })} : {}),
  }));

  // QA only; the native persistent Data route is unchanged. Current Owner
  // is enforced inside addTextRow, not inferred from OAuth consent.
  if(typedRecordQaEnabled()&&canWrite())mcpServer.registerTool("add_text_row",{
    description:"QA only: add one primary-text row to an existing single-text table as current Owner. Stable request_id replays the original record and receipt. Supply the current schema_version and field_id.",
    annotations:{readOnlyHint:false,destructiveHint:false},
    inputSchema:z.object({board_id:boardId,dataset_id:boardId,field_id:boardId,
      schema_version:z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
      request_id:z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),value:z.string().max(2000)}).strict(),
  },async({board_id,dataset_id,field_id,schema_version,request_id,value})=>{
    const command={boardId:board_id,datasetId:dataset_id,fieldId:field_id,
      schemaVersion:schema_version,requestId:request_id,value,actorId};
    return withWriteLease(async()=>{
      if(!admitted("board:write")||!typedRecordQaEnabled())return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
      if(board_id!==grant.boardId)return errorText("BOARD_ACCESS_DENIED");
      try{return output(await addTextRow(db,command,{beforeWriteSubmit}));}
      catch(error){return errorText(error instanceof CanvasPatchAdmissionRevoked?"GRANT_ADMISSION_EXPIRED_OR_INVALID":
        error instanceof TypedRecordPermissionDenied?"BOARD_ACCESS_DENIED":
        error instanceof TypedRecordGuardDenied?"SERVICE_GUARD_DENIED":
        error instanceof TypedRecordFieldInvalid?"INVALID_FIELD":
        error instanceof TypedRecordSchemaConflict?"SCHEMA_VERSION_CONFLICT":
        error instanceof TypedRecordRequestConflict?"REQUEST_ID_CONFLICT":
        error instanceof TypedCatalogLimit?"CATALOG_ROW_LIMIT_500":
        error instanceof PersistedWriteRejectedError?"WRITE_REJECTED":
        error instanceof TypedRecordCommitUnknown?"COMMIT_OUTCOME_UNKNOWN: retry same request_id":
        "TYPED_RECORD_OPERATION_FAILED");}
    },request_id,{tool:"add_text_row",...(board_id===grant.boardId?{identity:textRowOperationIdentity(command)}:{})});
  });

  // This first TYPED dataset mutation is not a new production entitlement
  // for an old board:write grant. Local/disposable QA only until explicit
  // versioned consent and full relational policy are separately approved.
  if(typedRecordQaEnabled() && canWrite())mcpServer.registerTool(
    "patch_typed_record",{
      description:"QA only: CAS patch one writable typed text field; computed cells derive server-side. Operation receipt is independent of canvas.",
      annotations:{readOnlyHint:false,destructiveHint:false},
      inputSchema:z.object({
        board_id:boardId,dataset_id:boardId,record_id:boardId,
        schema_version:z.number().int().positive(),
        expected_version:z.number().int().positive(),
        request_id:z.string().trim().min(1).max(128),
        set:z.record(boardId,z.union([
          z.string().max(2000),z.number().finite(),z.boolean(),z.null()
        ]))
      }).strict()
    },async({
      board_id,dataset_id,record_id,schema_version,expected_version,request_id,set
    })=>{
      const command={boardId:board_id,datasetId:dataset_id,recordId:record_id,
        schemaVersion:schema_version,expectedVersion:expected_version,
        requestId:request_id,set,actorId};
      let identity:ReturnType<typeof typedRecordOperationIdentity>|undefined;
      if(board_id===grant.boardId){
        try{identity=typedRecordOperationIdentity(command);}
        catch(error){if(!(error instanceof TypedRecordFieldInvalid))throw error;}
      }
      return withWriteLease(async()=>{
        if(!admitted("board:write"))return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
        if(board_id!==grant.boardId)return errorText("BOARD_ACCESS_DENIED");
        try{
          return output(await patchTypedRecord(db,command,{beforeWriteSubmit}));
        }catch(error){
          return errorText(error instanceof CanvasPatchAdmissionRevoked
            ? "GRANT_ADMISSION_EXPIRED_OR_INVALID"
            : error instanceof TypedRecordPermissionDenied ? "BOARD_ACCESS_DENIED"
            : error instanceof TypedRecordGuardDenied ? "SERVICE_GUARD_DENIED"
            : error instanceof TypedRecordFieldInvalid ? "INVALID_FIELD"
            : error instanceof TypedRecordSchemaConflict ? "SCHEMA_VERSION_CONFLICT"
            : error instanceof TypedRecordVersionConflict ? "VERSION_CONFLICT"
            : error instanceof TypedRecordRequestConflict ? "REQUEST_ID_CONFLICT"
            : error instanceof PersistedWriteRejectedError ? "WRITE_REJECTED"
            : error instanceof TypedRecordCommitUnknown
              ? "COMMIT_OUTCOME_UNKNOWN: retry same request_id"
              : "TYPED_RECORD_OPERATION_FAILED");
        }
      },request_id,{tool:"patch_typed_record",...(identity?{identity}:{})});
    });

  if (canWrite()) mcpServer.registerTool("delete_canvas_entity", {
    description: "Delete a node/link by UUID with a current version check. Destructive action. FOLDER_NOT_EMPTY means move or delete the children first. ENTITY_HAS_LINKS means delete incident links first.",
    annotations: { readOnlyHint: false, destructiveHint: true },
    inputSchema: z.object({
      board_id: boardId, entity_id: canvasId,
      expected_version: z.number().int().positive(),
    }).strict(),
  }, async ({ board_id, entity_id, expected_version }) => withWriteLease(async()=>{
    if (!admitted("board:write")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try {
      return output(await deleteCanvasEntity(db, {
        boardId: board_id, actorId, id: entity_id, expectedVersion: expected_version,
      }));
    } catch (error) { return canvasFailure(error); }
  },undefined,{tool:"delete_canvas_entity"}));

  // Applet runtime data uses a separate Jazz state revision so a counter
  // click never mutates its canvas geometry/source version.
  if (canRead()) mcpServer.registerTool("get_applet_state", {
    description: "Read the shared runtime state of a Dim0 persist applet on the OAuth-approved board.",
    annotations: { readOnlyHint: true },
    inputSchema: z.object({ board_id: boardId, note_id: canvasId }).strict(),
  }, async ({ board_id, note_id }) => {
    if (!admitted("board:read")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try { return output(await getSharedAppletState(db, board_id, actorId, note_id)); }
    catch (error) { return canvasFailure(error); }
  });

  if (canWrite()) mcpServer.registerTool("update_applet_state", {
    description: "Set a shared Dim0 applet state JSON object. Read get_applet_state first and pass its exact version; conflict returns VERSION_CONFLICT.",
    annotations: { readOnlyHint: false, destructiveHint: false },
    inputSchema: z.object({
      board_id: boardId, note_id: canvasId,
      expected_version: z.number().int().nonnegative(),
      value: z.record(z.string(), z.unknown()),
    }).strict(),
  }, async ({ board_id, note_id, expected_version, value }) => withWriteLease(async()=>{
    if (!admitted("board:write")) return errorText("GRANT_ADMISSION_EXPIRED_OR_INVALID");
    if (board_id !== grant.boardId) return errorText("BOARD_ACCESS_DENIED");
    try {
      return output(await saveSharedAppletState(db, {
        boardId: board_id, noteId: note_id,
        actorId, expectedVersion: expected_version, value,
      }));
    } catch (error) { return canvasFailure(error); }
  },undefined,{tool:"update_applet_state"}));

  // This stateless transport is per HTTP request. A standalone GET stream
  // cannot dispatch tool writes, but it can hold the Node listener open
  // forever. Close only that stream on shutdown; leave POST responses to
  // their ordinary completion/lease path.
  const passiveShutdown = request.method === "GET" ? readShutdown : undefined;
  const closePassiveStream = () => {
    transport.closeStandaloneSSEStream();
    // A shutdown during transport setup may precede the SSE headers.
    // Cancel only this GET connection; do not race a second response.
    if (!response.headersSent && !response.writableEnded) response.destroy();
  };
  response.once("close", () => {
    passiveShutdown?.removeEventListener("abort", closePassiveStream);
    void mcpServer.close().catch(() => {});
  });
  try {
    await mcpServer.connect(transport as Transport);
    if (passiveShutdown && (response.destroyed || response.writableEnded)) {
      await mcpServer.close();
      return;
    }
    if (passiveShutdown?.aborted) {
      response.writeHead(503, { "cache-control": "no-store", Connection: "close" }).end();
      return;
    }
    passiveShutdown?.addEventListener("abort", closePassiveStream, { once: true });
    await transport.handleRequest(request, response);
  } catch {
    if (!response.destroyed) {
      if (!response.headersSent) response.writeHead(500);
      if (!response.writableEnded) response.end();
    }
  }
}

/** A passkey cookie is NEVER a credential for the private MCP. */
export function handlePrivateMcp(
  req: IncomingMessage,
  res: ServerResponse,
  db: Db,
  jazzAccountFor: (subject: string) => Promise<string>,
  readShutdown?: AbortSignal,
): boolean {
  const url = new URL(req.url ?? "/", privateAuthConfig().origin);
  if (url.pathname !== "/patchboard-private-mcp") return false;

  void (async () => {
    if (req.headers.origin && req.headers.origin !== privateAuthConfig().origin) {
      res.writeHead(403, { "cache-control": "no-store" });
      res.end();
      return;
    }
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value !== undefined) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    // The guard sees only headers/method. The original Node request body is
    // left untouched for the official MCP Streamable HTTP transport.
    const verificationRequest = new Request(resource(), {
      method: req.method ?? "POST",
      headers,
    });
    let subject: string | undefined;
    let grant: VerifiedBoardGrant | null = null;
    let grantedScopes: Set<string> = new Set();
    const debugAuth = process.env.PATCHBOARD_MCP_AUTH_DEBUG === "1";
    let claimsReached = false;
    const verification = await requireMcpAuth(auth, (_request, claims) => {
      claimsReached = true;
      if (typeof claims.sub !== "string" || !claims.sub) {
        return new Response(null, { status: 401 });
      }
      const verified = requireConsentBoundBoardGrant(claims.patchboard_grant_id, claims.sub,
        claims.azp ?? claims.client_id, claims.scope);
      if (verified && !claims.patchboard_grant_id && debugAuth) {
        console.info("PRIVATE_MCP_CONSENT_RECOVERY_PASS");
      }
      if (!verified) {
        if (debugAuth) console.warn("PRIVATE_MCP_GRANT_REJECT", JSON.stringify({
          hasSubject: typeof claims.sub === "string",
          hasGrantClaim: typeof claims.patchboard_grant_id === "string",
          hasAzp: typeof claims.azp === "string",
          hasClientId: typeof claims.client_id === "string",
        }));
        return new Response(null, { status: 401, headers: { "cache-control": "no-store" } });
      }
      subject = claims.sub;
      grant = verified;
      grantedScopes = new Set(typeof claims.scope === "string" ? claims.scope.split(/\s+/).filter(Boolean) : []);
      return new Response(null, { status: 204 });
    }, { resource: resource(), challengeScopes: (qaHttpsCatalogProfile()||persistentMcpTableCreateEnabled()) ? [...scopes,"table:create"] : scopes })(verificationRequest);

    if (verification.status !== 204 || !subject || !grant) {
      if (debugAuth) console.warn("PRIVATE_MCP_AUTH_REJECT", JSON.stringify({
        status: verification.status,
        bearerPresent: typeof req.headers.authorization === "string" &&
          req.headers.authorization.startsWith("Bearer "),
        claimsReached,
      }));
      for (const [name, value] of verification.headers) res.setHeader(name, value);
      res.setHeader("Cache-Control", "no-store");
      res.writeHead(verification.status);
      res.end(Buffer.from(await verification.arrayBuffer()));
      return;
    }
    if (req.method !== "POST" && req.method !== "GET" && req.method !== "DELETE") {
      res.writeHead(405, { allow: "POST, GET, DELETE" });
      res.end();
      return;
    }
    const row = privateAuthDatabase().prepare("SELECT name FROM user WHERE id = ?").get(subject) as
      | { name: string } | undefined;
    if (!row) {
      res.writeHead(401, { "cache-control": "no-store" });
      res.end();
      return;
    }
    // Durable server-only SQL admission serializes against the SAME grant row
    // as revokeBoardGrant. A POST token already admitted before revocation
    // may finish only if its Jazz command still passes current membership.
    // Cached descriptors and new requests after the revoke commit deny.
    const admission = admitVerifiedMcpGrant(
      privateAuthDatabase(), grant, grantedScopes
    );
    if (!admission) {
      res.writeHead(401, { "cache-control": "no-store" });
      res.end();
      return;
    }
    // Only a verified subject becomes the Jazz actor; never a caller-supplied id.
    const actorId = await jazzAccountFor(subject);
    // The sealed external issuer cannot use a pre-seal grant to reach
    // another board, or a grant whose subject is no longer current Owner.
    const profile=qaHttpsCatalogProfile();
    if(profile && ((grant as VerifiedBoardGrant).boardId!==profile.boardId ||
      (await db.one(app.boards.where({id:profile.boardId})))?.ownerId!==actorId)){
      res.writeHead(401,{"cache-control":"no-store"});res.end();return;
    }
    await executePrivateMcp(req, res, db, actorId, row.name, grantedScopes, grant, admission, readShutdown);
  })().catch(() => {
    if (!res.headersSent) res.writeHead(503, { "cache-control": "no-store" });
    if (!res.writableEnded) res.end();
  });
  return true;
}
