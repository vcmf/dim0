---
name: dim0-board
description: Operate a shared Dim0 infinite canvas through the board-scoped OAuth MCP tools. Use for reading cards, creating visible canvas nodes, version-checked title/body edits, modifying applet source or shared state, and confirming collaborator attribution. Never infer identity from a ChatGPT name; use Jazz actors and authorized board grants.
---

# Dim0 collaborative board workflow

## Connect and choose the authorized board

Run `list_boards` first. Only the board explicitly approved during the
OAuth consent flow is accessible. If the expected board is absent, have the
account holder sign into **their own** Dim0 browser profile, redeem a board
invite, and reconnect/approve it. Do not try guessed board IDs or ask for
access tokens. Use `list_canvas_entities` for canonical visible cards, links,
folders, slides and applets. `read_board` reads a separate legacy collection,
not the current canvas.
To find a note by title, body or ID across folders, call `search_notes` with
the authorized board ID and a query. Continue with the returned `next_offset`
until it is null, including after an empty page. Read the selected entity
before editing. Concurrent insertions or deletions can shift search pages.

## Create a canvas card

Prefer `write_note` for ordinary Markdown cards. Provide the authorized
`board_id`, a fresh UUID `id`, `title`, `markdown`, `x`, `y`, and an optional
`note_type` (defaults to rectangle). Choose rectangle, text, sheet, ellipse,
diamond, soft-diamond, tag, layered-circle, layered-rectangle, thought-cloud,
capsule, layered-diamond, or slide. For a slide frame use the slide title and
empty Markdown if no body is needed. An optional `parent_id` must be an existing
folder on the board; null or omission means root. The server supplies the
canonical native defaults. If a response is lost, read the supplied ID
before attempting another creation.

For artifact types not covered by this typed contract, the existing
`create_canvas_entity` accepts a complete canvas payload. Do not use
`create_note`: it stores a different legacy note. Preserve the board scope,
unique ID, and existing payload format.

## Create and navigate nested folders

Use `create_folder` with `board_id`, a fresh UUID `id`, `title`, `x`, `y`,
and optional `parent_id` (omit or null for root). Existing native limits
are two nested levels and ten folders per layer. Use `navigate` with
`target: "root"` or the folder ID; for `target: "up"` supply the current
folder ID as `current_folder`. This returns committed breadcrumbs and
children. Use the returned `folder_id` explicitly in subsequent writes;
MCP navigation never changes a global cursor or the user's on-screen view.
An existing folder's deep link uses the board URL with `?root_id=<folder-id>`.

## Move cards between folders

Call `move_canvas_entities` with `board_id`, `entities` (1–100 objects with
`entity_id` and current `expected_version`), `parent_id` (folder UUID or null
for root), and a stable `request_id`. Include connected nodes and their links
together; move a folder by its ID, not its descendants. The move is atomic
and preserves content, geometry and applet state. Reuse an identical request
ID only for an identical retry. On conflict, re-read; never replay a stale move
under a new request ID without considering intervening edits.

## Group and ungroup canvas entities

Use `group_canvas_entities` with `board_id`, current `entities` (ID and
expected version), `mode` (group or ungroup), a stable `group_id` and
`request_id`. Choose a new UUID for a new group. Group at least two entities
in one folder; ungroup selected members without altering other memberships.
Grouping changes style.groupIds, not coordinates or folder hierarchy.
Move an entire group together or ungroup before splitting layers.

## Atomically create a new diagram

Prefer `create_answer_diagram` for a new bounded rectangle diagram. Supply
`board_id`, explicit `parent_id` (folder UUID or null for root), stable
`request_id`, `kind` (Mapify rooted tree or Schemify connected graph),
2-12 nodes with fresh UUIDs, titles and Markdown, and 1-30 links with fresh
UUIDs, source_id, target_id and label. Only link new nodes in that command.
The server lays out and commits all nodes, links and receipt atomically.
On an unknown outcome retry the entire identical command, not a new plan
or request ID. Exact replay returns original entity IDs. Changed content
under the same request ID conflicts. DIAGRAM_REQUEST_CANCELED is a
terminal fenced request; never retry it as a new operation automatically.
Use individual note/link/layout tools for specialized shapes or edits to
existing entities.

## Arrange selected notes

Use `arrange_notes` with `board_id`, 2–60 same-folder node IDs and current
versions in `entities`, a fresh stable `request_id`, and optional
`direction` (`auto`, `LR`, `RL`, `TB`, `BT`). First set `preview: true`
if you need projected positions and bounds without changing the board.
Then commit with `preview: false`; an identical committed retry replays
the receipt. On version conflict reread the affected nodes. Connections
and unrelated fields are preserved. Bounds use committed dimensions and
caption reserves, not live browser measurements or camera position.


## Connect two nodes

Use `link_notes` with `board_id`, a fresh UUID `id`, `source_id`, `target_id`,
and optionally `label`, `path_style` (bezier/straight/polyline),
`source_arrowhead` and `target_arrowhead` (none/arrow/barb/arrow-filled).
Both endpoints must already exist in the same folder and board; the parent
is inferred. Read the supplied ID after an uncertain create. A connected
node returns ENTITY_HAS_LINKS on deletion; remove incident links first.

## Delete a canvas entity

Read the entity and its current version first; use `delete_canvas_entity`
only after user authorization. A nonempty folder returns FOLDER_NOT_EMPTY;
move or delete its children first. Raw replacement cannot change parentId
or convert folder type. USE_MOVE_CANVAS_ENTITIES directs you to the
versioned batch move; read the new version before any other edit.

## Rename or edit a card without losing fields

1. Locate the target with `list_canvas_entities` and read its entire record
   with `get_canvas_entity`.
2. For a title or ordinary Markdown body, call `patch_canvas_entity` with
   the same board/entity IDs, the current `expected_version`, a new stable
   `request_id`, and exactly one `field_patch`: `{ "label_markdown": "Title" }`
   or `{ "content_markdown": "Body" }`. Reuse the same request ID and inputs
   only for an identical retry. The server preserves unrelated fields.
3. For a declarative applet, load `learn_generate_applet`. Use `write_note`
   with `note_type: "applet"` and the JSX in `markdown`; use `patch_canvas_entity`
   with `field_patch: { "applet_source": "..." }` for a source edit. The shared
   compiler rejects invalid source before commit, and runtime state is retained.
   Other executable formats remain outside this typed contract. Avoid raw
   replacement for ordinary edits; use the typed formatting operation below.
4. If `VERSION_CONFLICT` occurs, **do not retry stale input blindly**.
   Re-read the current version, compare edits and ask which change to keep.

`updatedBy` is assigned by the server from the OAuth bearer subject's
Jazz account. Do not claim that a display name, ChatGPT identity or
text in the card proves the writer's identity.

## Format, resize or reconnect a canvas entity

Read the current entity. Call `format_canvas_entity` with `board_id`,
`entity_id`, current `expected_version`, stable `request_id` and an
allowlisted `patch`. Example patch:
`{"position":{"x":200,"y":150},"size":{"width":320,"height":180},"style":{"backgroundColor":"#fed7aa"}}`.
For a node use position, size, z_index, pinned or visual style; for a slide
frame use slide_name to change its presentation name. For a link use link_label,
visual style (including pathStyle, sourceArrowhead, targetArrowhead), or
endpoints with source_id and target_id in the same folder. Reconnecting to a
different node uses its center. Existing content and group/folder membership
are preserved. Reuse an identical request for replay; after a stale version
read again. Do not pass arbitrary payloads, change entity type, or set parent
or group membership through formatting; use the dedicated operations.

## Shared documents and citations

Use `doc_search` with the authorized board ID and a query. Cite returned
`docTitle`, `docId`, `chunkId` and `documentVersion`; use the quoted
passage, not a guessed answer. Metadata-only documents need their text
uploaded first.

Use `write_document` for extracted Markdown or plain text, not PDF bytes.
Supply a UUID `id`, `title`, `markdown`, `pages`, and stable
`request_id`. Creation uses `expected_version: 0`, `x`, `y`, and an
optional `parent_id`. Replacement requires the current entity version and
user approval, and omits placement fields. Retry the identical request
only with the same request ID. The receipt includes separate entity and
document content versions. The existing native upload dialog parses PDFs
with its configured parser. Search does not expose a document from another
board. Deleting a document also deletes its canonical text.

## Shared applet runtime state

For persist-enabled applets, read the canonical JSON state with
`get_applet_state`. To change it, send the **exact**
`expected_version` and a JSON object to `update_applet_state`. The
state revision is **separate** from the canvas geometry/source revision.
A stale update is rejected instead of silently overwriting a second editor.
If the tool is missing from a previously installed connection, reconnect
and refresh the MCP tool list. Large/invalid state objects are rejected.

## Confirm a second editor

Each collaborator must independently sign in to Dim0 while connecting their
own ChatGPT account. The owner creates a card; the friend reads it, renames it
and records the returned version. Owner re-reads and checks the same card ID,
a higher version and the friend's different `updatedBy` Jazz actor. Verify
viewer access cannot write. If the friend's browser was already signed in as
the owner, the connection may legitimately act as the owner: reconnect
from their own browser profile/passkey before testing.

## Create a text table in the catalog QA sprint

When the user asks to create a table, first use list_boards to obtain the
authorized board ID. Look for call-api-write on this connection. If it is
unavailable, explain that table creation is unavailable on this connection.
For an owner who explicitly approved table:create and board:write, call
call-api-write with operation dataset.create.v1. Supply board_id, request_id,
name, primary_field_name and default_view_name under input. Choose a fresh
request_id per user action and retain it for an identical retry. On an
uncertain outcome, retry only with that same payload and ID. On a conflict
or denial, report it. On success return datasetId, fieldId and defaultViewId.
A request to create a table must never fall back to creating a canvas card.

## Images, freehand ink and explicit connector anchors

If advertised, use `write_canvas_artifact` with the authorized board ID, fresh
entity UUID, title, optional parent_id and artifact. Image artifact: type image,
image {url, caption?}, position {x,y}, size {width,height}. Supply only a user-approved
HTTPS reference or a small raster data URL. Do not invent URLs, upload bytes or
send credentials. Ink artifact: type ink, stroke {samples:[{x,y,pressure}],size,
thinning?,smoothing?,streamline?}, optional stroke_color and opacity. Geometry
is normalized by the native canvas engine. Read the original UUID before retrying
an uncertain create.

For an existing image or ink node, read the current entity and use
`format_canvas_entity` with expected_version, stable request_id and
patch.image_reference or patch.ink_stroke respectively. Omit caption to preserve
it; null clears it. An ink stroke replacement determines its position and size.

For precise connectors, link_notes accepts anchors {source,target,control_point?}
instead of source_id/target_id. Each endpoint is {node_id,local_offset?} or
{world_point:{x,y}}. Use parent_id for a free connector in a folder; attached
endpoints must belong to the same folder. Update through
format_canvas_entity.patch.connector_anchors using the same structure.
Omit control_point to retain the curve midpoint, or set it to null to reset.
Never bypass a stale version, folder or board denial with a raw mutation.
