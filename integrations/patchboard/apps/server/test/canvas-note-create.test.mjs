import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createJazz, sqlite } from "jazz-tools/backend";
import { app } from "@patchboard/jazz-schema";
import permissions from "@patchboard/jazz-schema/private.permissions.json" with { type: "json" };
import templates from "@patchboard/jazz-schema/canvas-note-templates.json" with { type: "json" };
import { createTypedCanvasNote, markdownNoteTypes } from "../src/canvas-note-create.ts";
import { createCanvasEntity, getCanvasEntity, CanvasConflict, CanvasPermissionDenied, CanvasInvalid } from "../src/canvas-entity-service.ts";

process.env.JAZZ_APP_DIR = new URL("../../../packages/jazz-schema", import.meta.url).pathname;
test("typed notes preserve native defaults, validate folder/role, and commit once per ID", async () => {
  const path = await mkdtemp(join(tmpdir(), "jazz-typed-note-"));
  const server = await createJazz({ app, permissions, store: sqlite({ path }), authenticate: () => null }).ready();
  const db = server.db;
  const boardId = randomUUID(), owner = randomUUID(), viewer = randomUUID(), folderId = randomUUID();
  try {
    await db.insert(app.boards, { title: "Typed notes", ownerId: owner }, { id: boardId }).wait({ tier: "global" });
    await db.insert(app.boardMembers, { boardId, userId: viewer, role: "viewer" }).wait({ tier: "global" });
    await createCanvasEntity(db, { boardId, actorId: owner, kind: "node", payload: {
      id: folderId, graphUid: boardId, version: 1, type: "note", style: { type: "folder" },
    } });
    for (const note_type of markdownNoteTypes) {
      const input = { id: randomUUID(), title: note_type, markdown: "Body", note_type, x: -12, y: 34, parent_id: folderId };
      const result = await createTypedCanvasNote(db, boardId, owner, input);
      assert.equal(result.id, input.id);
      assert.equal(result.version, 1);
      assert.equal(result.updatedBy, owner);
      assert.deepEqual(result.payload.style, templates[note_type].style);
      assert.deepEqual(result.payload.properties.nodeSize, templates[note_type].properties.nodeSize);
      assert.deepEqual(result.payload.properties.nodePosition.position, { x: -12, y: 34 });
      assert.equal(result.payload.parentId, folderId);
      assert.equal(result.payload.content.markdown, "Body");
      if(note_type==="slide")assert.deepEqual(result.payload.properties.slideName,{type:"text",text:note_type});
      assert.deepEqual(await getCanvasEntity(db, boardId, viewer, input.id), result);
      await assert.rejects(() => createTypedCanvasNote(db, boardId, owner, input), CanvasConflict);
    }
    const input = { id: randomUUID(), title: "Default", markdown: "Body", x: 0, y: 0 };
    await assert.rejects(() => createTypedCanvasNote(db, boardId, viewer, input), CanvasPermissionDenied);
    await assert.rejects(() => createTypedCanvasNote(db, boardId, owner, { ...input, parent_id: randomUUID() }), CanvasPermissionDenied);
    await assert.rejects(() => createTypedCanvasNote(db, boardId, owner, { ...input, note_type: "applet" }), CanvasInvalid);
    const result = await createTypedCanvasNote(db, boardId, owner, input);
    assert.equal(result.payload.style.type, "rectangle");
    assert.equal(result.payload.parentId, undefined);
  } finally {
    await server.close();
    await rm(path, { recursive: true, force: true });
  }
});
