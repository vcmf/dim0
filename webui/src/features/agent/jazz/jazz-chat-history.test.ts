import { describe, expect, it } from "vitest"
import { engineCases } from "@/test/engines"
import { ChatRepo } from "../store/chat-repo"
import { toLlmHistory } from "../local/chat-history"
import { jazzChatKey, jazzMessage, jazzTurnContext, withJazzToolResult } from "./jazz-chat-history"

for (const { label, make } of engineCases) {
  describe("Jazz assistant transcript (" + label + ")", () => {
    it("keeps account/board histories isolated and restores tool outcomes and context", async () => {
      const engine = await make()
      try {
        const repo = new ChatRepo(engine)
        const scope = { subjectId: "subject", accountId: "actor", boardId: "board" }
        const key = jazzChatKey(scope)
        const context = jazzTurnContext(scope.boardId, "folder", ["note", "note"], "Board title")
        const user = jazzMessage(scope, "user", "Edit selected note", context)
        const assistant = withJazzToolResult(jazzMessage(scope, "assistant", "Done"), "navigate",
          {target:"folder"}, {folder_id:"folder",version:2})
        await repo.saveTranscript(key, key, [user, assistant])
        const restored = await repo.getMessages(key)
        const history = toLlmHistory(restored)
        expect(history[0].content).toContain('"board_title":"Board title"')
        expect(history[0].content).toContain('"current_folder":"folder"')
        expect(history[0].content).toContain('"selected_entity_ids":["note"]')
        expect(history[1].content).toContain('name="navigate"')
        expect(history[1].content).toContain('"version":2')
        expect(await repo.getMessages(jazzChatKey({...scope, accountId:"other"}))).toEqual([])
        expect(await repo.getMessages(jazzChatKey({...scope, boardId:"other"}))).toEqual([])
        expect(await repo.listByBoard(scope.boardId)).toEqual([])
      } finally { engine.close() }
    })

    it("keeps overlapping turns and their timestamps without restoring stale history", async () => {
      const engine = await make()
      try {
        const a = new ChatRepo(engine), b = new ChatRepo(engine)
        const scope = { subjectId: "subject", accountId: "actor", boardId: "board" }
        const key = jazzChatKey(scope)
        const u1 = jazzMessage(scope,"user","first"), a1 = jazzMessage(scope,"assistant","")
        const u2 = jazzMessage(scope,"user","second"), a2 = jazzMessage(scope,"assistant","")
        await Promise.all([a.mergeMessages(key,key,[u1,a1]), b.mergeMessages(key,key,[u2,a2])])
        await b.mergeMessages(key,key,[u2,{...a2,content:{markdown:"second finished"}}])
        await a.mergeMessages(key,key,[u1,{...a1,content:{markdown:"first finished"}}])
        const messages = await b.getMessages(key)
        expect(messages).toHaveLength(4)
        expect(messages.find(m=>m.id===a2.id)?.content.markdown).toBe("second finished")
        expect(messages.find(m=>m.id===a1.id)?.content.markdown).toBe("first finished")
        expect(messages.find(m=>m.id===u1.id)?.createdAt).toBe(u1.createdAt)
        expect(u1.createdAt).toBeTruthy()
        expect(JSON.parse(jazzTurnContext("board","folder",[],"Board",{nodeId:"page",kind:"sheet"})).active_page).toEqual({id:"page",type:"sheet"})
        expect(JSON.parse(jazzTurnContext("board",null,[],"Board",null)).active_page).toBeNull()
      } finally { engine.close() }
    })
  })
}
