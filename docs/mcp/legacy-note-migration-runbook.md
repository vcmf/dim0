# SashAI legacy note migration — operator runbook

## Scope and rollout decision

The original `app.shapes` note rows and `app.mcpRequests` receipts remain
intact. The private board note route, private MCP create_note/read_board and
the public example MCP handler retain their original semantics. This is a
copy migration, not a cutover, dual-write, or automatic startup job.
Legacy rects, tasks, comments, proposals and other dependent legacy data are
outside this note-only import; they remain untouched in the legacy store.

The schema migration adds a server-only `legacyCanvasNoteMigrations` ledger.
Its primary key is the source shape ID. The import uses the original ID unless
it is occupied by a canonical entity on any board. The fallback is a
deterministic UUID derived from the board/source IDs. If the fallback is also
occupied (including by another legacy shape), report a blocked collision and
do not overwrite either record.

Each imported canonical entity contains the original text, fill, position,
dimensions and z-index. It uses the native rectangle defaults for fields
that did not exist in the source. Its new creation timestamp is the import
time; the source schema has no original creation timestamp. The immutable
ledger stores the original source snapshot, including historical author ID
and name if present, original legacy receipt IDs, the mapped canvas ID,
source and committed-payload hashes, migration actor and time. Unknown
historical authors remain null. The canonical updatedBy identifies the
current Jazz Owner who authorized/imported the copy, not a fabricated
historical write. Original receipt lookups continue to return source IDs.

## Rehearse on an offline copy

1. Fence all ingress/writers for the source store. Gracefully stop the
   server, verify it exited, and use the existing
   `integrations/patchboard/scripts/stopped-store-copy.mjs` workflow to
   make a verified backup and a separate rehearsal copy. Do not modify the
   original or copy from a live process.
2. Confirm the board UUID and its current Jazz Owner UUID. Run from
   `integrations/patchboard/apps/server` with the repository's pinned Node and
   pnpm dependencies. The command needs the absolute existing Jazz store
   directory inside the **copy** (the directory containing jazz.sqlite),
   not the Better Auth directory or a new store.
3. Obtain a read-only application-data plan. Opening a store can apply
   additive Jazz schema migrations; this is why rehearsal uses a copy.

```sh
export SASHAI_LEGACY_MIGRATION_OFFLINE=1
pnpm exec tsx src/legacy-note-migration-cli.ts plan "$JAZZ_COPY" "$BOARD_ID" "$OWNER_ID"
```

The `LEGACY_MIGRATION_REPORT` JSON line gives source count, canonical count,
plan hash and per-source status/IDs/collision mapping. It does not print
note text or author names. Verify each collision and any blocked/invalid
source. The planner refuses to silently truncate boards beyond the existing
500-entity/500-note boundary or 5,000 legacy receipt bound.

4. With the reviewed plan hash, apply to the **copy**. The command requires
   the same plan hash and recomputes it in the write transaction, so drift
   between plan and apply rejects the entire write. It also checks the
   current board Owner inside the transaction. The offline acknowledgement
   and lsof are not substitutes for fencing distributed writers.

```sh
pnpm exec tsx src/legacy-note-migration-cli.ts apply "$JAZZ_COPY" "$BOARD_ID" "$OWNER_ID" "$PLAN_HASH"
```

5. Rerun plan and apply with the new hash. Existing imports are recognized
   by the ledger, not by text or matching titles. Expect created=0 for an
   unchanged source. Missing/deleted or modified targets and changed sources
   are reported, not duplicated or overwritten. Validate canonical IDs,
   text, geometry, historical attribution and original receipt replay.
   Start the rehearsal copy and verify native and MCP readback of the same
   canonical entity.

## Rollback

With ingress fenced and the store stopped, get a rollback plan and apply
its reviewed hash:

```sh
pnpm exec tsx src/legacy-note-migration-cli.ts rollback-plan "$JAZZ_COPY" "$BOARD_ID" "$OWNER_ID"
pnpm exec tsx src/legacy-note-migration-cli.ts rollback "$JAZZ_COPY" "$BOARD_ID" "$OWNER_ID" "$ROLLBACK_HASH"
```

Rollback removes only imported v1 entities whose committed payload, actor,
original source snapshot and receipt IDs still match the ledger and which
have no current incoming connector/parent reference or applet/document
state. It leaves original shapes/receipts unchanged and marks the ledger
rolled_back. A later apply does not silently resurrect a rolled-back note.
Changed, missing or linked entities are reported for manual reconciliation;
do not erase later user edits. Full-store backup is the recovery route for
a separately approved complete rollback.

## Cutover remains a separate decision

This tool has no HTTP/MCP registration, does not migrate live boards by
itself and never disables compatibility endpoints. Legacy writes can still
diverge after the import; rerun the plan to find drift, not to auto-merge it.
Switch consumers to canonical write_note/get_canvas_entity and versioned
patches first. Reconcile collisions and later writes; approve a fenced
production migration window, verify counts/IDs and receipt behavior, then
retire legacy create_note/read_board only after the remaining consumers
have moved. No production data was migrated in this sprint.
