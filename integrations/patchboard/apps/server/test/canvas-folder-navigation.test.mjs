import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJazz, sqlite } from "jazz-tools/backend";
import { app } from "@patchboard/jazz-schema";
import permissions from "@patchboard/jazz-schema/private.permissions.json" with { type: "json" };
import { createCanvasFolder, createTypedCanvasNote } from "../src/canvas-note-create.ts";
import { navigateCanvasFolder } from "../src/canvas-folder-navigation.ts";
import { createCanvasEntity, CanvasConflict, CanvasPermissionDenied, CanvasInvalid } from "../src/canvas-entity-service.ts";

process.env.JAZZ_APP_DIR = new URL("../../../packages/jazz-schema", import.meta.url).pathname;
test("typed folder navigation and native hierarchy limits use authoritative Jazz records", async () => {
  const path = await mkdtemp(join(tmpdir(), "jazz-folder-"));
  const server = await createJazz({ app, permissions, store: sqlite({ path }), authenticate: () => null }).ready();
  const db = server.db;
  const boardId = randomUUID(), sibling = randomUUID(), owner = randomUUID(), viewer = randomUUID();
  const placement = (title, parent_id = null, id = randomUUID()) => ({ id, title, x: 0, y: 0, parent_id });
  try {
    for (const id of [boardId, sibling])
      await db.insert(app.boards, { title: "Folders", ownerId: owner }, { id }).wait({ tier: "global" });
    await db.insert(app.boardMembers, { boardId, userId: viewer, role: "viewer" }).wait({ tier: "global" });
    const create = input => createCanvasFolder(db, boardId, owner, input);
    const outerInput = placement("Outer");
    const outer = await create(outerInput);
    const inner = await create(placement("Inner", outer.id));
    const note = await createTypedCanvasNote(db, boardId, owner, { ...placement("Nested note", inner.id), markdown: "Nested body" });
    const result = await navigateCanvasFolder(db, boardId, viewer, { target: inner.id });
    assert.equal(result.folder_id, inner.id);
    assert.equal(result.parent_id, outer.id);
    assert.deepEqual(result.breadcrumb, [{ id: outer.id, title: "Outer" }, { id: inner.id, title: "Inner" }]);
    assert.deepEqual(result.children, [{ id: note.id, kind: "node", version: 1, type: "rectangle", title: "Nested note" }]);
    const up = await navigateCanvasFolder(db, boardId, viewer, { target: "up", current_folder: inner.id });
    assert.equal(up.folder_id, outer.id);
    assert.deepEqual(up.children.map(child => child.id), [inner.id]);
    assert.equal((await navigateCanvasFolder(db, boardId, viewer, { target: "root" })).folder_id, null);
    await assert.rejects(() => create(outerInput), CanvasConflict);
    await assert.rejects(() => create(placement("Too deep", inner.id)), CanvasInvalid);
    await assert.rejects(() => create(placement("Not folder", note.id)), CanvasInvalid);
    await assert.rejects(() => createCanvasFolder(db, boardId, viewer, placement("Denied")), CanvasPermissionDenied);
    const other = await createCanvasFolder(db, sibling, owner, placement("Other board"));
    await assert.rejects(() => navigateCanvasFolder(db, boardId, owner, { target: other.id }), CanvasPermissionDenied);
    await assert.rejects(() => create(placement("Cross board", other.id)), CanvasPermissionDenied);
    for (let i = 1; i < 10; i++) await create(placement("Root " + i));
    await assert.rejects(() => create(placement("Eleventh")), CanvasInvalid);
    await assert.rejects(() => createCanvasEntity(db, { boardId, actorId: owner, kind: "node",
      payload: { id: randomUUID(), graphUid: boardId, type: "note", style: { type: "folder" } } }), CanvasInvalid);
    // Generic creation may not bypass the parent and depth rules.
    await assert.rejects(() => createCanvasEntity(db, { boardId, actorId: owner, kind: "node",
      payload: { id: randomUUID(), graphUid: boardId, parentId: inner.id, type: "note", style: { type: "folder" } } }), CanvasInvalid);
    assert.equal((await navigateCanvasFolder(db, boardId, viewer, { target: "root" })).children.length, 10);
  } finally { await server.close(); await rm(path, { recursive: true, force: true }); }
});
