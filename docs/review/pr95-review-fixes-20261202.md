# PR #95 review follow-up (#96, #98, #99)

Base of this follow-up: 2ac69059. The issue #96 clean-start decision
supersedes the original legacy-client compatibility concern: retain the
100-item default and 500 maximum; do not add a migration or compatibility shim.

## #96 — complete paginated reads

A dedicated hosted/browser proof seeds a separate, disposable board with
501 known IDs. It compares default (100), explicit first (500) and final
(1) pages, exact continuation and complete unique ID sets between the
actual native agent's HTTP adapter and scoped external OAuth MCP. It also
walks the six default-size external pages. No concurrent mutations.

The first new local proof exposed a real additional defect: the model
message view cropped the 100-item JSON at 20,000 characters, losing the
IDs and continuation. The raw page and durable tool log remain exact.
For bulky canvas pages the model view now emits a valid bounded
`entity_ids` array with every ID, `board_id`, `next_offset`, and an
explicit `projection: "ids_only"` marker. Smaller results remain unchanged.
Use `get_canvas_entity` for full records. The native tool description and
system prompt require following continuation for a complete inventory.
Tests cover the 500-ID upper bound and retention over six default pages.
This is not snapshot-consistent pagination during concurrent edits.

## #99 — atomic answer diagrams and replay

Mapify/Schemify share a new authenticated, browser-only command
`POST /patchboard-private/api/canvas/create-answer-diagram`. It validates
bounded node/link topology, parent and current edit rights, checks entity
IDs, builds canonical node/link payloads and computes below-content
layout with the existing planner. All nodes, links and receipt commit in
one Jazz serializable transaction. The existing server-owned
canvasBatchReceipts table binds request ID to board, actor, operation
and fingerprint; no schema migration or new MCP capability is required.
A changed input with a reused request ID is a conflict. An identical
replay returns the original IDs even after restart.

The accepted model plan and allocated IDs/request ID are frozen in
sessionStorage before the first write, scoped to the current account,
board, answer and action. The original folder is required for retry.
Reload in the same tab can retry without a provider key or new model
call; confirmed success consumes the pending plan. Closing/discarding the
tab's session storage loses its local retry pointer, not the server's
receipt. This is not a cross-device pending-action synchronization
feature. Notify's existing single-node operation is unchanged.

Server regression tests for both kinds stage nodes then inject a failure
before the first link, check zero new entities and zero receipts, retry,
replay a lost response, restart, verify unchanged IDs/count and test
permission, input and ID conflicts. Browser scenario #89 intercepts
the actual command, aborts before submit, loses a successful committed
response, reloads and retries the same plan. Both paths use actual
Jazz/MCP readback and scripted model transport.

## #98 — hosted headless acceptance

The original failed hosted artifact (46744805732 / 142991458763) recorded
only generic Error at the broad setup stage; the original message and
stack were not preserved. The expected disabled-profile 404s and blank
page cannot identify the original exception. On Mac the original
headless run with added diagnostics passed all 12. A possible offline
store ownership race was identified: stopping a pnpm wrapper did not
require the actual Jazz child to exit cleanly before offline access.
The UI rehearsal now launches the actual backend child directly,
requires graceful exit before opening SQLite, parks both browser pages
during offline access, and explicitly restores authenticated routes.
The original empty-store assertion and all 12 named scenarios remain.
Setup and offline substeps have distinct names; failure diagnostics
preserve sanitized messages/types and source locations. No raw headers,
request bodies or credential values are added.

A subsequent headless run captured an unstyled board on a sidebar click
(the existing signup harness already guarded against missing CSS). A
bounded read-only navigation helper verifies loaded stylesheet rules
before UI interactions; it retries only a page GET, never a click,
consent or mutation. All UI scenario failures use the existing sanitized
diagnostics recorder. The 501-ID proof produces a separate result in the
uploaded diagnostics artifact. Do not equate local passes with hosted
acceptance; the final hosted job must be checked on the actual PR head.

> Superseded for atomic diagram exposure and deleted-target recovery by [the #100–101 follow-up](pr95-diagram-parity-recovery-20261202.md). The earlier local/hosted results remain historical evidence.
