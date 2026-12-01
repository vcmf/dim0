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
  })
}
