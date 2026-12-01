import type { ChatMessage } from "../types/chat"
import type { ToolCallStep, ToolName } from "../types/stream"
import type { JazzIdentity } from "@/features/board/jazz/jazz-auth-client"
import { getLocalStores } from "@/features/local-stores"

export type JazzChatScope = { subjectId: string; accountId: string; boardId: string }

export const jazzChatScope = (identity: JazzIdentity, boardId: string): JazzChatScope =>
  ({ subjectId: identity.id, accountId: identity.accountId, boardId })

// Separate index and chat key from local boards and other authenticated accounts.
// Nothing in this repository is a shared board entity or a provider credential.
export const jazzChatKey = (scope: JazzChatScope) =>
  "jazz-assistant:v1:" + [scope.subjectId, scope.accountId, scope.boardId].map(encodeURIComponent).join(":")

export const loadJazzChat = async (scope: JazzChatScope): Promise<ChatMessage[]> =>
  (await getLocalStores()).chats.getMessages(jazzChatKey(scope))

export const saveJazzChat = async (scope: JazzChatScope, messages: ChatMessage[]) => {
  const key = jazzChatKey(scope)
  return (await getLocalStores()).chats.mergeMessages(key, key, messages)
}

export function jazzTurnContext(boardId: string, rootId: string | null, selectedIds: readonly string[], boardTitle?: string,
  surface?: { nodeId: string; kind: string } | null): string {
  return JSON.stringify({ board_id: boardId, board_title: boardTitle, current_folder: rootId,
    active_page: surface ? { id: surface.nodeId, type: surface.kind } : null,
    selected_entity_ids: [...new Set(selectedIds)] })
}

export function jazzMessage(scope: JazzChatScope, role: "user" | "assistant", text: string, context?: string): ChatMessage {
  return {
    id: crypto.randomUUID(), role, chatUid: jazzChatKey(scope), createdAt: new Date().toISOString(),
    content: { markdown: text },
    properties: context ? { context: { type: "text", text: context } } : {},
  }
}

// The existing ChatRepo accepts structured tool traces. Do not apply the
// legacy name alias navigate->fetch: native Jazz navigate is a folder operation.
export function withJazzToolResult(message: ChatMessage, name: string, args: unknown, result: unknown): ChatMessage {
  const output = typeof result === "string" ? result : JSON.stringify(result) ?? "null"
  const failed = result !== null && typeof result === "object" &&
    ("error" in result || ("ok" in result && result.ok === false))
  const step: ToolCallStep = {
    type: "tool_call", id: crypto.randomUUID(), name: name as ToolName, thought: "",
    arguments: { input: args }, output, state: failed ? "failed" : "completed", eventMessages: [],
  }
  return { ...message, properties: { ...message.properties,
    reasoning: { type: "reasoning", reasoning: [...(message.properties.reasoning?.reasoning ?? []), step] } } }
}
