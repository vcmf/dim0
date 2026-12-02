import { createHash } from "node:crypto";
import { z } from "zod";
import type { Db } from "jazz-tools";
import { canvasBoardRole, canvasEntityIdPattern, resolveCanvasFolderPath, CanvasPermissionDenied } from "./canvas-entity-service.ts";

export const presenceInput = z.object({
  board_id: z.string().uuid(),
  root_id: z.string().regex(canvasEntityIdPattern).nullable(),
  client_id: z.string().uuid(),
  cursor: z.object({ x: z.number().finite().min(-1e8).max(1e8), y: z.number().finite().min(-1e8).max(1e8) }).strict().nullable(),
  leave: z.boolean().optional(),
}).strict();
type Input = z.infer<typeof presenceInput>;
type Entry = { id: string; board: string; folder: string | null; actor: string; name: string; color: string; cursor: Input["cursor"]; expires: number };
const PALETTE = ["#2563eb", "#b45309", "#15803d", "#be185d", "#7c3aed", "#0e7490"];
const TTL = 12000;

/** Volatile single-process awareness, not membership or durable board content. */
export class CanvasPresence {
  private entries = new Map<string, Entry>();
  async update(db: Db, actor: string, subject: string, name: string, input: Input, now = Date.now()) {
    await canvasBoardRole(db, input.board_id, actor);
    const path = await resolveCanvasFolderPath(db, input.board_id, input.root_id);
    const folder = path.at(-1)?.id ?? null;
    for (const [id, entry] of this.entries) if (entry.expires <= now) this.entries.delete(id);
    const id = createHash("sha256").update(JSON.stringify([subject, input.client_id])).digest("hex").slice(0,32);
    if (input.leave) {
      this.entries.delete(id);
      return { peers: [] };
    }
    const color = PALETTE[parseInt(id.slice(0,8),16) % PALETTE.length]!;
    if (!this.entries.has(id) && this.entries.size >= 4096) {
      const oldest = [...this.entries.values()].sort((a,b)=>a.expires-b.expires)[0];
      if (oldest) this.entries.delete(oldest.id);
    }
    this.entries.set(id,{ id,board:input.board_id,folder,actor,name:name.slice(0,100)||"Collaborator",color,cursor:input.cursor,expires:now+TTL });
    const candidates = [...this.entries.values()].filter(e=>e.id!==id && e.board===input.board_id && e.folder===folder).slice(0,64);
    const peers = await Promise.all(candidates.map(async entry=>{
      try { await canvasBoardRole(db, entry.board, entry.actor); }
      catch (error) {
        if (error instanceof CanvasPermissionDenied) {
          if (this.entries.get(entry.id) === entry) this.entries.delete(entry.id);
          return null;
        }
        throw error;
      }
      if (this.entries.get(entry.id) !== entry || entry.expires <= now) return null;
      return { id:entry.id,name:entry.name,color:entry.color,cursor:entry.cursor };
    }));
    return { peers: peers.filter(peer=>peer!==null) };
  }
}
export const canvasPresence = new CanvasPresence();
