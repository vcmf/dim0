# SashAI native assistant and private MCP implementation audit

Baseline `9e56d47d`. Reviewed issues #57, #59 and #60, the roadmap in PR #58 at `dcd01b26`, the sprint specification at that revision, and historical presentation commit `a6e3a378`. “Local” below means the existing browser agent on supported non-Jazz boards. “Native” means an authenticated Jazz board using the implementation in this branch. Capability equivalence covers the result, authorization, scope, revision, attribution and retry behavior.

## Architecture and reuse

CodeGraph caller traces on the baseline tree connect `useChatSubmit` to InputBar, FloatingIsland and pending-board prompts, `executeToolCall` to `runAgent`, and the latter to local submit, transform and local agent hooks. `mutatorFor` serves the legacy note tools. Separate traces for `createCanvasEntity` and `patchCanvasLabelMarkdown` converge from both private board routes and private MCP. Review the call sites in [the agent loop](../../webui/src/features/agent/engine/agent-loop.ts), [local tool assembly](../../webui/src/features/agent/local/use-local-submit-prompt.ts), [board tools](../../webui/src/features/agent/engine/tools.ts), [session routes](../../integrations/patchboard/apps/server/src/private-board-routes.ts), [MCP registration](../../integrations/patchboard/apps/server/src/private-mcp.ts) and [the new native binding](../../webui/src/features/agent/jazz/board-tools.ts).

Keep two authentication adapters. Browser sessions resolve the Jazz account and board role. MCP handlers resolve an OAuth grant, board, scopes and actor, then acquire the existing write lease where required. Both call the same server operation. Keep actor, role and authorization out of model-supplied arguments. Wrap raw entity primitives in named server operations when a workflow needs hierarchy, layout, multi-record consistency, format validation or search. Return IDs, authoritative versions and typed failure information. Introduce each operation with both adapters and a paired fixture. A blanket transport proxy, a new agent server, and a broad migration of StoreMutator all increase the work needed for the first durable write.

Reuse the historical floating frame, existing send control, BYOK streaming client, agent loop, canonical note factory, private session transport, OAuth server, entity services and Jazz SSE projection immediately. Existing search, layout and skill code should contribute pure algorithms or data. StoreMutator assumes an editable local scene, while the collaborative board spans multiple folders. The full legacy submit hook also owns transcript persistence, provider preferences and runtime service discovery. Selectively adapt those dependencies to the native identity before enabling more legacy paths. The native composer uses explicit ephemeral BYOK and the existing device-local ChatRepo under a verified subject/account/board namespace.

## Capability matrix

All 15 unconditional and four conditional tools from the full local chat catalog are represented. MCP entries refer to the private board endpoint. “Raw” means a client can construct a generic payload and does not have the full validation, convenience or guarantees of the local operation.

| Local tool | Native Jazz chat (current increment) | External MCP (current increment) | Remaining paired outcome |
|---|---|---|---|
| write_note | Typed Markdown, slide frames and validated declarative applets | write_note (shared semantic operation); create_canvas_entity (raw) remains | Media, ink and legacy executable formats remain |
| edit_note | Versioned title, ordinary Markdown, validated applet source and separate typed formatting | patch_canvas_entity and format_canvas_entity; update_canvas_entity (full replacement) remains | Legacy formats and arbitrary raw payload edits remain |
| get_note | get_canvas_entity by board and ID | get_canvas_entity | Match semantic note projection, short references and cross-folder discovery |
| link_notes | Shared typed link creation | link_notes (shared); raw create remains | Exact connection ID and version; same-board/layer endpoints enforced |
| arrange_notes | Shared versioned selection layout with preview | arrange_notes (shared) | Committed sizes, conservative captions; no unselected-obstacle avoidance |
| create_answer_diagram | Native response actions and agent tool | create_answer_diagram (shared) | Atomic new rectangle graph and layout, stable caller IDs, replay or terminal canceled receipt |
| group_canvas_entities | Shared atomic group/ungroup | group_canvas_entities (shared) | Membership and revision parity; preserves other fields |
| navigate | Shared root/folder/up inspection and per-turn working folder | Same committed child/breadcrumb result, explicit current_folder for up | Restored history; each new turn takes the current on-screen folder and selection |
| create_folder | Typed folder creation with native defaults and existing limits | Same create_folder command; raw creation also validates parent/depth/cap | Atomic reparent and nonempty-delete guard implemented; recursive subtree delete excluded from MVP |
| search_notes | Shared search in third PR | search_notes added in third PR; baseline had bounded list only | Verified cross-folder snippets, revisions and continuation; snapshot consistency during concurrent changes remains open |
| save_memory | Pending | None | Decide personal vs explicitly shared board memory; authorize creation |
| update_memory | Pending | None | Same boundary, expected revision |
| delete_memory | Pending | None | Same boundary, explicit target and deletion confirmation |
| recall_memory | Pending | None | Same boundary, filtered retrieval with provenance |
| learn_generate_diagram | Shared versioned native guidance | learn_generate_diagram (shared) | Existing shapes, link validators and layout compose linked diagrams |
| learn_generate_applet | Shared canonical guide and validated authoring | learn_generate_applet, write_note, patch_canvas_entity and state calls | Paired source create/edit, invalid rejection, independent state retention |
| learn_generate_html_widget | Pending | No equivalent resource | Agree supported legacy types and publish compatibility guidance |
| web_search (runtime) | Pending | None | Client-owned web research or an explicitly consented shared service |
| fetch (runtime) | Pending | None | Decide client ownership and board-import contract; preserve confirmation |
| code_interpreter (runtime) | Pending | None | Scoped execution and result contract; separate from persistent code-note execution (#54) |
| doc_search (runtime) | Shared Jazz document search | doc_search (shared) | Versioned citations and identical passages; existing local-only attachments need re-upload |

The separate local aliases create_note, update_note and list_boards are not additional registrations in the production local submit array. Local transform runs a subset (writeNote and linkNotes). The public example MCP server registers read_board and create_note separately. Its note collection and the private compatibility create_note handler must not be used as evidence of a Jazz canvas write.

### Private MCP inventory in the opposite direction

| Operation advertised to eligible grants | Native chat coverage (current increment) | Boundary or dependency |
|---|---|---|
| list_boards | Shared authorized board ID and title in native turn context | OAuth discovery is limited to the grant; no redundant model tool |
| read_board | Canonical canvas read tools, not legacy shapes | Legacy collection migration/retirement decision required |
| create_note | Native creates a canvas entity | Compatibility note collection has different storage semantics |
| list_canvas_entities, get_canvas_entity | Both callable | Board role vs board:read; both list surfaces return the same committed record page (default 100, max 500, follow next_offset); exact get returns one committed record |
| create_canvas_entity | Typed notes, slide frames, applets, folders, links, documents, image references and ink | Arbitrary payloads, other media and legacy executable formats remain external-only |
| write_note | Shared Markdown, slide frames and validated declarative applet creation | Same server command; caller-supplied UUID, type, content, position, valid folder parent |
| write_canvas_artifact | Shared typed image reference and freehand ink creation | Canonical native payload, existing ink geometry engine, caller UUID, valid folder parent |
| create_folder, navigate | Shared typed folder creation and caller-local navigation | Root / UUID / up, committed breadcrumb and children; no global cursor |
| update_canvas_entity | Typed content, formatting, hierarchy, group, applet and document operations | Arbitrary raw replacement and legacy executable/special metadata remain MCP-only |
| format_canvas_entity | Shared typed geometry, style, pinning, stacking, slide name, image references, ink and connector anchor edits | Versioned allowlisted patch; preserves unrelated fields; stable receipt; same-layer endpoints |
| patch_canvas_entity | Title, ordinary Markdown body and validated applet source change | Expected version plus stable request ID; same Jazz transaction and audit receipt |
| learn_generate_diagram | Shared versioned diagram guidance | Same canonical guide with Jazz-specific IDs and versions |
| link_notes | Shared attached or free-anchor connection | Same-board/layer attached endpoint checks; explicit world points and local offsets |
| group_canvas_entities | Shared versioned group/ungroup | Same-layer selection, receipt replay |
| arrange_notes | Shared versioned layout/preview | Shared Dagre and mind-map math, bounded selection, receipt replay |
| create_answer_diagram | Shared atomic planned diagram | One transaction for 2–12 nodes, 1–30 links and layout; exact receipt; stable request ID |
| move_canvas_entities | Shared typed batch reparent; native and MCP readback in both directions | Versioned entities, explicit parent, stable request receipt, same board and incident link consistency |
| delete_canvas_entity | Shared native/MCP versioned delete; native confirmation | FOLDER_NOT_EMPTY; move children first |
| write_document, doc_search | Shared content ingestion/replacement and search | Current document and entity revisions, board-scoped chunks, stable receipts |
| get_applet_state, update_applet_state | Implemented in the second increment. Native write, external read and stale external write tested | Versioned applet state is independent of canvas source |
| read_typed_view | Shared authorized view query; QA parity verified | QA gate, read grant plus separate revocable view share |
| patch_typed_record | Shared QA record patch; native persistent primary-text adapter | QA gate, writable field policy and optimistic revision |
| call-api-write | Native create_table; exact shared dataset.create.v1 result | Only dataset.create.v1; feature enabled, current Owner, explicit table:create and board:write |
| add_text_row | Shared primary-text row creation in disposable QA | Current Owner, active single-text dataset, current schema revision, board:write, stable receipt |

Selection, viewport, presentation and open folder are local context. Serialize explicit targets for operations needing them. Manual canvas import/export, board sharing, account administration and provider settings are distinct surfaces; inclusion in either AI catalog requires a deliberate permission and product decision. Automatic provider-key sharing, personal transcript sharing and global camera changes have no role in board parity.

## Delivery sequence and acceptance

Indicative active engineering time for one developer, excluding review and provider/consent decisions. Split rows into smaller PRs per operation when the work exceeds two days. The browser test in the first PR compares actual model tool discovery with the OAuth tool list and drives the real session and MCP adapters using a scripted provider.

| Order | Effort | Deliverable and independent acceptance |
|---|---:|---|
| 1. Native chat and shared entity slice (#59/#57) | 1–2 days | Native composer → browser agent → authorized Jazz create/read/rename → independent MCP get/patch → browser reload sees same ID, writer and version. Local proof covers this path. |
| 2. Note bodies and ordinary authoring (#57) | 0.5–1 day per operation | Typed title/body, explicit ID, readback by both clients. Stale edit rejected, retry produces one mutation, viewer only discovers reads. |
| 3. Hierarchy and search (#50/#51) | 1–2 days each | Shared parent validation, scoped paths and paginated all-layer hits. Use nested folders and more than 500 entities; reject foreign board, invalid parent and cycles. |
| 4. Links, bounded layout and artifact guidance (#52/#53) | 1–2 days each | Validated endpoints, supported types, shared guidance and schema. Verify connected diagram, applet source and state from both clients, concurrent human edit survives. |
| 5. Finish native assistant (#59) | 1–2 days each for provider and history | Bridge managed models/entitlements and native account preferences; live provider turn. Persist scoped conversation and tool receipts; reload and continue, switch account, downgrade role and revoke access during a turn. Include selection, folder and attachment context. |
| 6. Data, documents and runtime services (#57/#54) | 1–3 days per approved capability | Bridge existing catalog, typed-view, record and applet commands under the same policy. Search returns verifiable document citations. Personal memory, web and execution each require a scope decision and cross-client result or documented owner-approved exclusion. |
| 7. External activity (#60) | 1–2 days for single-instance pilot, additional time for distributed delivery | Opt-in per viewer. Two clients, overlapping calls, cancel, expiry, failure and reconnect. Read-only viewers see only permitted board activity; manual editing and other users' cameras stay usable. |

Treat activity as observation. A connected client may be idle. Emit events around admitted operations after board and scope checks, including reads when advertised. withWriteLease alone sees only writes. Publish opaque operation ID, board scope, safe client label, lifecycle and expiry; never publish prompts, arguments, credentials or model reasoning. A missed terminal event expires to unknown. Multiple instances need shared ephemeral delivery or an explicitly single-instance pilot. Disabling the local composer in observation mode is a reversible viewer preference, independent of OAuth and board permissions.

## Preventing drift

For each new board capability, update both inventories, declare scope and read/write/consent policy, and add an independent reverse-direction readback. CI must check actual discovered tools against an explicit mapping and run the paired browser journey. Expand fixtures to cover model schemas, read-only discovery, conflicts, revocation, retries and final stored state. Treat new unmatched operations as issue #57 gaps until a paired test passes or a scoped exception has an owner and rationale. Keep reports of unit success, real provider inference and real Jazz/MCP persistence separate.


### Third increment: board note search

Both clients now expose search_notes over one role-checked server operation. It walks 24 nodes per request in ID order, matches title, body or ID and returns snippets, parent IDs, revisions and a continuation. A client must continue through empty pages. The scan operates on live Jazz data; concurrent creation or deletion may shift offsets. Snapshot-consistent indexing and document attachment search are separate work. The paired fixture compares both clients' complete result for the same query.

### Fourth increment: ordinary note-body editing (#57)

Native `edit_note` accepts exactly one of `title` or `markdown`. MCP `patch_canvas_entity` accepts exactly one of `label_markdown` or `content_markdown` in `field_patch`. Both route to `patchCanvasMarkdown`, retaining current board write authorization, CAS, stable-request receipts, attribution and protected MCP write leases. Only the chosen Markdown field changes; unrelated payload fields remain intact. The additive Jazz migration extends the audit-event field enum without rewriting existing records.

The installed Helium rehearsal, using the scripted provider and real OAuth MCP, verifies native body commit at v2, identical MCP replay, rejection of stale MCP write, MCP commit at v3, and an independent Viewer observing both changes and the reloaded committed record. Evidence marker: `NATIVE_NOTE_BODY_PARITY_PASS`. The original seven-tool rehearsal also passes. Real Jazz integration tests cover receipt replay, conflict, preservation of unrelated fields, Viewer denial, and restart.

This is ordinary Markdown body editing only: typed creation beyond rectangles, applet/code/widget source and style editing remain separate capabilities. The provider in this rehearsal is scripted; live provider acceptance is still outstanding.


### Fifth increment: typed ordinary note creation (#57)

Native and MCP expose `write_note`, backed by the same `createTypedCanvasNote` service and existing transactional canvas insert. All 12 ordinary Markdown node types (rectangle, text, sheet, ellipse, diamond, soft-diamond, tag, layered-circle, layered-rectangle, thought-cloud, capsule and layered-diamond) use defaults generated from the existing native factory and checked for drift by the frontend test. Current board permission and UUID uniqueness are enforced in the existing insert; an explicit parent must resolve to an existing folder on the board inside the transaction. Raw create remains available to existing MCP clients; read-only grants do not discover the new write. The typed tool does not accept applet/code/widget source, media, slides or folder creation; their specialized contracts remain separate. Use the existing caller UUID to read back after an uncertain result, not a second ID. The paired browser fixture creates an ellipse via chat and a sheet via MCP and compares the committed records in the opposite interface.


### Sixth increment: folder creation and navigation (#50/#57)

Typed `create_folder` uses the native folder defaults and the same Jazz transaction as ordinary notes. Parent resolution, cycle/depth checks, and the ten-folders-per-layer limit are applied to typed and generic creation, including concurrent creates within the transaction. Existing native limits (root + two nested levels) are generated from the UI policy and drift-checked. `navigate` reads committed children and breadcrumbs for root, a folder UUID, or up; MCP passes current_folder explicitly, and native chat retains the working folder for subsequent writes during the turn without changing the user's visible scene. The paired fixture creates a folder in chat, writes a child inside it, creates a nested folder through MCP, compares readback and navigation, rejects a third nesting level, and checks an independently authenticated Viewer after reload. Remaining #50: batch reparent and incident links, generic update/delete hierarchy enforcement, subtree lifecycle, and large-board pagination beyond the existing 500-entity limit.

### Seventh increment: atomic reparent (#50/#57)

Both adapters expose `move_canvas_entities`, accepting 1–100 explicit entity IDs and expected versions, a destination folder ID or null for root, and a stable request ID. The Jazz transaction validates membership, versions, the resulting folder tree and affected links, then changes only parent and version fields. Move folders by their roots; descendants and applet runtime state stay attached to their IDs. Include both endpoints and their incident links when relocating connected nodes. Atomic batch receipts retain committed metadata for identical retries and protect the existing MCP write drain. The paired fixture moves a note into a nested folder from native chat, replays and reads the commit through MCP, moves it back through MCP, and verifies native and independent Viewer readback. The existing 500-entity snapshot limit remains; generic update/delete hierarchy enforcement, subtree deletion, grouping, layout and other typed artifact operations remain separate.


### Eighth increment: hierarchy integrity and deletion (#50/#57)

Generic replacement cannot alter a parent or convert a folder to/from another node type: it returns USE_MOVE_CANVAS_ENTITIES or FOLDER_TYPE_IMMUTABLE. Use the existing atomic move command, then read the current version before unrelated edits. Deleting a nonempty folder rejects with FOLDER_NOT_EMPTY inside the transaction, preserving children, links and folder version. Native chat exposes the same delete_canvas_entity command and asks for explicit approval; external MCP retains its destructive annotation. Empty folder deletion is supported; recursive deletion is intentionally excluded from MVP. Native manual canvas writes also fail closed with the hierarchy error instead of misleadingly reporting a stale version.


### Ninth increment: typed connections (#52/#57)

`link_notes` creates a directed attached connection with a caller-chosen UUID, canonical native link defaults, optional label, path and arrowheads. The existing renderer resolves unspecified offsets to node centers. The server transaction infers the common parent from both endpoints; raw attached link create/update also checks endpoint existence, board and layer. Existing free-point links retain their empty-string endpoint format. Connected nodes cannot be deleted until their incident links are removed (ENTITY_HAS_LINKS). Native chat and OAuth MCP share the same command, and paired browser acceptance checks native-created and MCP-created connection records, cross-layer rejection and independent Viewer readback after reload.


### Tenth increment: typed group and ungroup (#52/#57)

`group_canvas_entities` changes the existing `style.groupIds` arrays for an explicit, same-layer selection of up to 100 versioned nodes or links. Group mode requires at least two targets; ungroup removes only the named membership and preserves every other group, position, content and runtime state. No new group record or folder move is implied. Actor-scoped batch receipts replay identical commands, and protected MCP leases reconcile against the committed receipt. Reparent now rejects splitting an affected group across layers; move the whole group or ungroup first. The paired fixture groups two existing links through native chat, replays via MCP, ungroups through MCP and reads back from chat and an independent Viewer.

### Eleventh increment: bounded shared layout (#52/#57)

`arrange_notes` takes 2–60 explicit node IDs and versions in one folder, a direction (auto, LR, RL, TB or BT), and a stable request ID. Preview computes positions/bounds without mutation. Commit recomputes under the existing serializable batch, verifies all versions, changes only positions and versions of moved nodes, and atomically records the receipt. Replay recovers the original committed result; stale versions fail. The native local Dagre/mind-map geometry code was extracted into a pure shared module, preserving automatic bidirectional tree layout and cluster centering. Both clients use the same Jazz command. The service uses committed sizes/rotation and a conservative 68px caption reserve for captioned note types; it does not measure live DOM, move unselected obstacles, or mutate camera/selection. Layout may need another pass after content grows. Existing 500-entity snapshot limit applies.

### Twelfth increment: diagram authoring guidance (#52/#53/#57)

Both interfaces expose the original native diagram guide with a Jazz argument adapter. The deployable JSON guide is drift-checked against the existing Markdown source. Diagrams are ordinary committed note and link entities, not a second diagram format: use typed write_note, link_notes and arrange_notes. The paired rehearsal creates an ellipse/decision/rectangle flow with native chat, matches its exact node and connector records in MCP, then exercises preview and layout in both directions. No new diagram renderer or execution engine.

### Validated applet source

The typed write_note and edit_note / patch_canvas_entity adapters reuse the native declarative compiler and smoke test, built deterministically from the frontend validator into a server bundle with a drift check. Source edits retain the applet state version, use the existing content receipt and enforce CAS. Both guides are generated from the existing authoring prompts. Legacy generic raw payload routes remain compatible; typed validation does not imply a guarantee for all raw or legacy HTML/code payloads. The paired browser proof covers rejected invalid source, successful native create/edit and external edit/replay, identical records and retained state after independent Viewer reload.


### Resumable native conversation and reverse inventory

The existing ChatRepo persists each user message, completed tool arguments/results and final answer, scoped by verified auth subject + Jazz account + board in a separate local index. On reload the native session loads its own transcript; the existing history compactor feeds the recent turns and tool traces to the model. The current visible folder and selection IDs enter each turn's MessageContext. It does not store provider configuration, hidden reasoning, or replay tool calls automatically. A changed identity invalidates the displayed history and key; the board must be reopened. Browser/local storage only: no cross-device or shared transcript, no automatic model credential storage. The existing ChatRepo does not provide concurrent multi-tab transcript CAS.

The default-profile paired rehearsal now checks reverse MCP discovery as well as native discovery: 16 paired tools, exactly five remaining MCP-only registrations (list_boards, read_board, create_note, create_canvas_entity, update_canvas_entity). The last two are raw compatibility APIs that cover types/styles not yet supported by typed authoring. read_board/create_note address the legacy note collection, not the canonical canvas. Decide explicit migration/retirement versus exposing that collection natively. list_boards is bound to the approved single board; the native board is already fixed by route. The separate gated profile advertises read_typed_view and patch_typed_record only in disposable QA, and call-api-write only with an eligible profile, current Owner and explicit table:create consent. Do not equate browser catalog read/write to those OAuth permissions or silently enable production QA tools. A native assistant capability bridge must follow the same feature and consent policy, with explicit handling of view bearer tokens so they are not saved to chat history or sent to a provider unintentionally.

At the resumable-chat increment only document metadata was shared. The document increment below supplies the canonical text authority. Personal memory, fetch/web search, provider-owned tools and arbitrary code execution remain decision-dependent, not paired board commands. #60 remains deferred.

### Typed data native adapter

Native tool discovery now consults the verified board's active native catalog profile. create_table calls the existing createTextTable route with per-request user confirmation; the external call-api-write dataset.create.v1 continues to require table:create and board:write OAuth consent. patch_typed_record uses the gated QA patch or the narrower persistent primary-text row route. read_typed_view uses the existing filtered share query with the same board/dataset/view and restrictions. The user supplies a same-origin shared-view link in a dedicated password field; only public dataset/view IDs enter the model context. The bearer is kept in the current component's memory, cleared on reload/account changes, and never an input to a model tool. Cursors remain channel-specific. The existing user-facing catalog route gates are unchanged.

Installed Helium NATIVE_TYPED_DATA_PARITY_PASS on the disposable loopback QA typed profile: native denial leaves catalog empty, native user-approved table creation replays identically through explicitly consented MCP, native row edit v2 and external edit v3, identical filtered view read, reload v3; token absent from model traffic and IndexedDB. Old board:write-only grant still lacks table creation. Persistent HTTPS native primary row editing/filtered view support uses existing guards; external QA patch/read tools are NOT enabled there. Thus persistent-profile record/view cross-interface parity remains gated by an explicit production entitlement decision, not an implicit rollout. Existing row creation uses the native Data route (not a paired MCP tool yet).


### Shared documents and cited retrieval

The additive canvasDocumentTexts migration stores server-owned text chunks keyed by the canonical canvas document ID. Metadata and extracted chunks are created/replaced atomically with entity CAS and a stable request receipt. Content revision changes only on text replacement, not geometry updates. Deletion removes the text row atomically. Raw metadata-only documents can be populated through write_document; old local DocRepo text is not silently uploaded. Reuse the original Markdown chunker and Orama DocChunkIndex through a generated, drift-checked server bundle. doc_search returns the six best passages with document title/ID, chunk ID, document content version and entity version. Current board permission and citation revisions are checked before results return. Both adapters share the same command, and MCP writes use the existing protected lease and recovery receipt.

The native upload dialog accepts PDF with the existing configured parse client, plus Markdown and text (direct extraction); no new OCR provider or file-byte storage. Replacing an existing title asks for confirmation; native assistant replacement asks for approval. Limit: 5 MB input file, 30 pages, 200,000 extracted characters, 300 chunks per document and 10,000 searchable chunks per board under the existing 500-entity read boundary. Legacy metadata without text is not indexed.

NATIVE_DOCUMENT_PARITY_PASS: installed Helium uploaded a real Markdown file via the board UI; independent Viewer OAuth MCP retrieved its v1 citation; native assistant after reload returned exactly the same passage and citation. MCP replaced the document, v2 citation was identical from both interfaces, old search hit disappeared, exact retry replayed, and independent browser reload read the same entity. The scripted provider isolates the tool path; live PDF OCR and live model inference are not accepted by this test. The focused real Jazz regression also proves permission denial, replay/conflict, lease recovery and atomic deletion. Default inventory is now 18 paired registrations, with the five legacy/raw registrations still requiring decisions.


### Reverse inventory closeout: board context, typed formatting and slide frames

Default native tool discovery now has 19 paired model tools. The QA typed-data
profile adds three more paired capabilities. The external list_boards operation
is mapped to the native turn's verified board descriptor, not to an additional
model tool: both adapters use describeCanvasBoard, and each turn supplies the
authorized board ID and title. The Helium fixture compares the grant descriptor
with the actual provider request. Four external registrations remain unmatched
as registrations; raw compatibility operations are partly covered semantically.

- create_canvas_entity: prefer write_note (13 ordinary types including slide,
  plus the validated declarative applet), create_folder, link_notes or
  write_document. Typed slide creation uses native 960 x 540 defaults and sets
  the slide name. Remaining raw cases: image/media references, freehand ink,
  free-world connectors, legacy HTML/widget/code payloads and special metadata.
- update_canvas_entity: use patch_canvas_entity, format_canvas_entity,
  move_canvas_entities, group_canvas_entities, update_applet_state or
  write_document as appropriate. Formatting covers position/size, stacking,
  pinning, visual style, slide name, link label, arrowheads, connector path
  style and attached endpoints. Reconnection uses canonical center defaults;
  existing endpoint offsets are preserved unless the endpoint changes.
  Arbitrary media/ink replacement and exact free-world anchors/control points
  still need typed contracts. Presentation ordering and other special metadata
  are not accepted as covered merely because the raw API can store them.
- read_board and create_note: these compatibility tools address app.shapes,
  not the canonical canvas. Retain the current behavior until the owner
  approves a migration. Recommend one deterministic, idempotent migration to
  the canonical canvas: preserve source IDs where possible, record a stable
  mapping for collisions, copy text and geometry, preserve verified historical
  attribution and provenance without impersonating the original writer, and
  reconcile legacy request receipts before enabling new writes. Compare source
  and destination counts/IDs, preserve the original records and allow rollback.
  Deprecate legacy creation after consumer migration; retire compatibility reads
  only after verification and owner approval. Do not silently redirect old
  request IDs or delete legacy records.

NATIVE_FORMAT_PARITY_PASS: native format commits v2; MCP returns the same
receipt on retry, rejects stale input and commits v3; native get returns the
identical committed payload. Native slide creation is read identically by MCP,
and the MCP slide rename is read back by native at v2. Both adapters share the
same allowlisted formatting command, Jazz transaction, expected version and
protected write receipt. Geometry and visual edits leave unrelated content,
hierarchy and applet state intact. The focused real Jazz regression also covers
connector reconnection, cross-layer rejection, Viewer denial and lease recovery.

Keep #57 open for the legacy decision, outstanding raw artifact/anchor contracts,
production typed-data entitlement (including the existing row-creation route,
which is not yet a paired tool), and live provider acceptance. Personal memory,
web access and code execution remain decision-dependent; #60 remains deferred.

### Paired row creation (QA profile)

The existing addTextRow service now serves both native assistant add_text_row
and external add_text_row. The existing disposable loopback typed QA gate is
required for both AI registrations; the persistent browser Data row-create
route remains unchanged. Current Owner, active dataset, exact schema version,
primary single text field and row limit are enforced by the same transaction.
The MCP adapter reserves the durable protected write lease and checks live
admission before submission/replay. It records only the operation identity
and fingerprint, not the value. Unknown commit outcomes retain the lease;
the identical request ID replays the stable original row receipt. No new
production OAuth entitlement is introduced.

Installed Helium NATIVE_TYPED_DATA_PARITY_PASS: native consented table create,
native add_text_row at v1, same MCP request returns identical IDs/receipt
with replayed=true, changed value on the same request is rejected, authorized
saved view contains exactly one v1 row with the original field/value, native
patch v2 and MCP patch v3, exact shared view and reload. The focused catalog
regression checks admission denial before insert. The default profile is
unchanged (19 paired tools on the preceding formatting increment); disposable
QA has four additional paired typed-data capabilities.

Production decision: retain explicit Owner + table:create for table creation.
Before exposing production add_text_row or patch/read typed tools, approve a
versioned data entitlement (scoped to the board and permitted datasets/views),
including Owner-only row insertion, current editor field policy and a separate
revocable view credential. Existing board:write grants do not silently acquire
production data writes; QA flag must not be used as a production switch.

### Reversible legacy notes migration

Prepared the operator-only legacyCanvasNoteMigrations ledger and offline
plan/apply/rollback tool. See [the runbook](legacy-note-migration-runbook.md).
The source app.shapes and app.mcpRequests remain unchanged, and all three
legacy createMcpNote callers remain available. Original UUIDs are preferred,
deterministic fallback IDs are reported for collisions, blocked collisions
are not overwritten. The ledger preserves source text/geometry/fill/stacking,
historical author ID/name (including null for unverified guests), receipt IDs,
mapping, source/target hashes and migration actor; canonical updatedBy
records the import actor. No original timestamp is invented. Rollback
removes only unchanged, unreferenced imports and retains a tombstone.

Focused Jazz regression LEGACY_CANVAS_MIGRATION_PASS: 5 source notes, 4
imports, 2 collisions (1 blocked), exact legacy receipt replays, reopened
store, second run created 0, safe rollback removed 1 while preserving a
later edit, linked record and source-diverged record. Live store not
modified. Cutover and consumer retirement remain open; the command does not
introduce dual-write or automatic legacy reconciliation.

Installed Helium NATIVE_LEGACY_MIGRATION_PASS: old private browser and MCP
create paths seeded two notes; graceful stop, real offline CLI plan/apply and
second apply created 2 then 0; restarted store preserved the original
read_board result and create_note receipt replay; native chat and MCP
returned the identical imported entity at v1. The first attempted scripted
journey exceeded the existing per-turn tool budget, so the migrated read
was moved to a separate turn; the complete rerun passed.

### Typed media, ink and connector anchors (MVP)

The last raw-format increment covers these explicit operations without a generic
raw-payload model tool:

- `write_canvas_artifact` creates a canonical image-reference node (approved HTTPS
  URL without userinfo or small raster data URL, optional caption, position and
  size) or ink node (1–2000 world samples with pressure, stroke width and optional
  geometry controls). Native and server schemas are drift-checked; the server
  pins the same canvas-harness geometry implementation as the browser.
- `format_canvas_entity` accepts `image_reference` to replace the reference and
  optionally change or clear the caption; `ink_stroke` replaces pressure samples
  and derived bounds together. Existing geometry/style operations move, scale
  or recolor the resulting artifact. Type checks prevent using these patches
  on unrelated nodes. Stable receipts and expected versions remain mandatory.
- `link_notes` accepts the existing pair of attached node IDs or explicit
  `anchors`. Each endpoint is either a node with optional local offset or a
  free world point. Optional control point sets the canonical curve midpoint.
  `format_canvas_entity.connector_anchors` replaces the endpoints; omitted
  control point preserves it and null resets it. Attached endpoints must
  remain in the same board/layer. Free connectors can be moved without
  inventing attached nodes; existing link and group integrity rules still apply.

Creation uses the existing caller UUID and transactional insert. After an
uncertain create, read that UUID rather than generating another. These tools
do not upload binary files, fetch media on the server, or promise arbitrary
audio/video/file rendering, legacy HTML widgets/code execution, presentation
ordering or special metadata editing. Raw compatibility remains available
under its current permissions. The default paired inventory increases to 20;
the disposable typed-data QA slice adds four, and list_boards remains a
mapped board context rather than a redundant model tool.

Scanned PDF OCR is deferred from MVP acceptance: the real Markdown upload
and shared citation path already passed, while the existing configured PDF
parser has not received a live scanned-file fixture. Live model inference
remains separately unverified without an authorized provider key.

### PR #95 follow-up (#100–101): atomic graph and pending-target recovery

The native model tool and OAuth MCP now share `create_answer_diagram` and
the existing Jazz command used by Mapify/Schemify. The default paired
inventory is 21, plus five documented MCP-only/context registrations.
A fresh bounded rectangle graph is committed in one transaction; the
existing lower-level note/link/layout tools remain available for other
shapes and existing objects. The MCP operation reserves a durable grant
write lease, checks admission before submission, and uses the same
receipt identity as native HTTP. Recovery of a terminated worker verifies
the matching committed or terminal canceled receipt.

When a pending answer is retried in another folder, the native client
resolves the original exact command before changing the target. An
existing receipt confirms the original operation without a new copy. An
existing folder retains the original request; an absent target is not by
itself proof of noncommit. A terminal cancellation receipt is inserted
at the same deterministic receipt key, inside a serializable Jazz
transaction. Only an authoritative acknowledgment of that marker enables
the user to explicitly choose the current folder. A delayed creation
cannot win after this fence, and an unknown outcome keeps the original
identity. This resolution route never creates canvas objects. The
cancellation marker uses the existing server-owned receipt table;
no schema migration or wider OAuth scope is needed. Browser pending
plans remain same-tab/session-scoped.
