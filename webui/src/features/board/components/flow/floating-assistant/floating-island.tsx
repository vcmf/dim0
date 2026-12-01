import { useState, type KeyboardEvent } from "react"
import { toast } from "sonner"
import { SendMessageError } from "@/features/agent/api/send-message"
import { useChatSubmit } from "@/features/agent/hooks/use-chat-submit"
import { useChat } from "@/features/agent/hooks/chat-context"
import { DocAttachButton } from "@/features/agent/components/chat/doc-attach"
import { buildMessageContext, useHasMessageContext } from "@/features/agent/hooks/use-message-context"
import { SettingsButton } from "@/features/agent/settings/settings-button"
import { useHasUsableModel } from "@/features/agent/services/use-agent-availability"
import { FloatingIslandView } from "./floating-island-view"
import { ProgressLine } from "./progress-line"
import { useCurrentAssistantMessage } from "./use-current-assistant-message"
import { useBoardAppStore } from "../../../harness/store/board-app-store"


export interface FloatingIslandProps {
  boardId: string
  onOpenFullSheet: () => void
}


/**
 * Floating composer pill anchored at the bottom-center of the board.
 * Shares the active board chat via useSubmitPrompt; errors surface as toasts.
 */
export const FloatingIsland = ({ boardId, onOpenFullSheet }: FloatingIslandProps) => {
  const [input, setInput] = useState("")
  const latestAssistantMessage = useCurrentAssistantMessage()
  const isStreaming = latestAssistantMessage?.streaming === true
  const submit = useChatSubmit()
  // Document Q&A lives on the local (in-browser) agent only.
  const { local } = useChat()
  const hasMessageContext = useHasMessageContext()
  // Single boolean derivation — only re-renders when a surface opens or
  // closes, never when its content/title changes. Cheap.
  const hasActiveSurface = useBoardAppStore((s) => Boolean(s.activeNodeSurface))
  // The agent can't run without a usable model (managed when signed in, or a
  // BYOK model key). When absent we dim the composer and light the key icon.
  const hasModel = useHasUsableModel()

  const handleSubmit = async () => {
    if (isStreaming || !hasModel) return
    const trimmed = input.trim()
    if (!trimmed) return
    setInput("")
    try {
      const messageContext = buildMessageContext()
      await submit(trimmed, { attachedBoardId: boardId, messageContext })
    } catch (error) {
      const message = error instanceof SendMessageError
        ? error.message
        : error instanceof Error
          ? error.message
          : "Could not send message."
      toast.error(message)
    }
  }

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault()
      void handleSubmit()
    }
  }

  return <FloatingIslandView
    input={input} setInput={setInput} handleKeyDown={handleKeyDown}
    isStreaming={isStreaming} hasModel={hasModel} hasMessageContext={hasMessageContext}
    hasActiveSurface={hasActiveSurface} onOpenFullSheet={onOpenFullSheet}
    progress={<ProgressLine />}
    attachment={local && <DocAttachButton boardId={boardId} />}
    settingsControl={<SettingsButton emphasize={!hasModel} />}
  />
}
